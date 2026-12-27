import { finalizeEvent, generateSecretKey, getPublicKey, type VerifiedEvent } from "nostr-tools";
import { describe, expect, it } from "vitest";
import {
  eligibleResults,
  matchesFilter,
  probeTemplate,
  raceAll,
  raceLeader,
  raceTrack,
  summarize,
  type RaceDeps,
  type RaceProgress,
} from "./speedometer.ts";

type Filter = Record<string, unknown>;

interface RelayOpts {
  /** ms the socket takes to open. */
  openMs?: number;
  open?: boolean;
  /** ms from REQ to EOSE. */
  eoseMs?: number;
  /** Refuse the subscription (CLOSED instead of EOSE). */
  refuseSub?: boolean;
  /** Round trip of the first EVENT on the connection (the warm-up), ms. */
  firstMs?: number;
  /** Round trip of every later EVENT, ms. */
  ms?: number;
  /** Drop scored ping numbers (1-based) instead of delivering them. */
  drop?: number[];
}

/**
 * Several relays on one fake clock that advances with timers, so the order in
 * which lanes get ready and start pinging is observable.
 */
class Clock {
  t = 0;
}

class Relay {
  sockets: Sock[] = [];
  events = 0;
  /** Clock time of each EVENT received on the publisher socket. */
  eventAt: number[] = [];
  constructor(
    readonly url: string,
    readonly clock: Clock,
    readonly opts: RelayOpts,
  ) {}
}

class Sock {
  readyState = 1;
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  onclose: ((ev: CloseEvent) => unknown) | null = null;
  subs = new Map<string, Filter>();
  closed = false;

  constructor(readonly relay: Relay) {
    relay.sockets.push(this);
    const clock = relay.clock;
    setTimeout(() => {
      clock.t += relay.opts.openMs ?? 0;
      if (relay.opts.open === false) this.onerror?.(new Event("error"));
      else this.onopen?.(new Event("open"));
    }, 0);
  }

  later(ms: number, frame: unknown[]) {
    setTimeout(() => {
      this.relay.clock.t += ms;
      this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
    }, 0);
  }

  send(data: string) {
    const msg = JSON.parse(data) as unknown[];
    const o = this.relay.opts;
    if (msg[0] === "REQ") {
      if (o.refuseSub) return this.later(o.eoseMs ?? 1, ["CLOSED", msg[1], "auth-required: we only serve authenticated users"]);
      this.subs.set(msg[1] as string, msg[2] as Filter);
      this.later(o.eoseMs ?? 1, ["EOSE", msg[1]]);
    }
    if (msg[0] === "EVENT") {
      const ev = msg[1] as VerifiedEvent;
      const i = this.relay.events++;
      this.relay.eventAt.push(this.relay.clock.t);
      // Ping 0 on the wire is the warm-up; scored ping n is the n-th later event.
      // The OK takes half the round trip and the subscriber's copy the other half.
      const rtt = i === 0 ? (o.firstMs ?? o.ms ?? 10) : (o.ms ?? 10);
      this.later(rtt / 2, ["OK", ev.id, true, ""]);
      if (i > 0 && o.drop?.includes(i)) return;
      for (const s of this.relay.sockets) {
        for (const [id, filter] of s.subs) if (matchesFilter(ev, filter)) s.later(rtt / 2, ["EVENT", id, ev]);
      }
    }
  }

  close() {
    this.readyState = 3;
    this.closed = true;
  }
}

function field(opts: Record<string, RelayOpts>) {
  const clock = new Clock();
  const relays = new Map(Object.entries(opts).map(([url, o]) => [url, new Relay(url, clock, o)]));
  const deps: RaceDeps = {
    socket: (url) => new Sock(relays.get(url)!) as never,
    now: () => clock.t,
    timeoutMs: 40,
  };
  return { deps, relays };
}

function signed(n: number): { events: VerifiedEvent[]; warmup: VerifiedEvent } {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  const events = Array.from({ length: n }, (_, i) => finalizeEvent(probeTemplate(pk, i + 1), sk));
  return { events, warmup: finalizeEvent(probeTemplate(pk, 0), sk) };
}

const A = "wss://performant.example";
const B = "wss://slow-connect.example";
const C = "wss://down.example";

describe("warm race", () => {
  it("gets every lane connected and subscribed before any lane sends a ping, and starts them together", async () => {
    const { deps, relays } = field({ [A]: { openMs: 5, ms: 10 }, [B]: { openMs: 400, eoseMs: 50, ms: 10 } });
    const { events, warmup } = signed(5);
    const seen: RaceProgress[] = [];
    const runs = await raceAll([A, B], events, warmup, deps, (p) => seen.push(p));

    // Each lane reports ready once it is subscribed, before the warm-up.
    for (const url of [A, B]) {
      const stages = seen.filter((p) => p.url === url).map((p) => p.stage);
      expect(stages).toEqual(["connecting", "connected", "subscribed", "ready", "warmup", "ping", "ping", "ping", "ping", "ping", "done"]);
    }
    // The fast lane waited at the line: its first EVENT went out only after the slow lane was ready.
    const slowReady = relays.get(B)!.eventAt[0];
    expect(relays.get(A)!.eventAt[0]).toBe(slowReady);
    expect(runs.every((r) => r.notStarted === false && r.pings.length === 5)).toBe(true);
  });

  it("keeps connection and subscription setup out of every scored ping", async () => {
    const { deps } = field({ [A]: { openMs: 300, eoseMs: 200, ms: 20 } });
    const { events, warmup } = signed(5);
    const [run] = await raceAll([A], events, warmup, deps);
    // Both sockets open in parallel, and each adds its open time to the shared fake clock.
    expect(run.connectMs).toBe(600);
    expect(run.readMs).toBe(200);
    expect(run.pings.map((p) => p.deliverMs)).toEqual([20, 20, 20, 20, 20]);
    expect(summarize(run).deliverP50).toBe(20);
  });

  it("sends one visible warm-up ping first and leaves it out of the pings, the p50, the lane and the submission", async () => {
    // The first EVENT on the warm connection is slow (a cold first ping); the scored ones are steady.
    // One lane, so the shared fake clock only counts this relay's own replies.
    const { deps, relays } = field({ [A]: { firstMs: 150, ms: 60 } });
    const { events, warmup } = signed(5);
    const runs = await raceAll([A, B], events, warmup, deps);
    const [a] = runs;
    expect(relays.get(A)!.events).toBe(6);
    expect(a.warmup).toMatchObject({ n: 0, deliverMs: 150, ok: true });
    expect(a.pings.map((p) => p.n)).toEqual([1, 2, 3, 4, 5]);
    expect(a.pings.map((p) => p.deliverMs)).toEqual([60, 60, 60, 60, 60]);
    expect(summarize(a).deliverP50).toBe(60);

    const entries = runs.map((run) => ({ run, done: true }));
    const track = raceTrack(entries, 5);
    expect(track.lanes[0].segments).toHaveLength(5);
    expect(track.lanes[0].totalMs).toBe(300);
    expect(track.lanes[0]).toMatchObject({ warmup: "delivered", warmupMs: 150 });
    // A's cold first ping would have lengthened its lane by 150 ms had it been scored.
    expect(raceLeader(entries, 5, true)).toBe(A);

    expect(eligibleResults(runs, 5)).toEqual([
      { relay_url: A, attempted: 5, deliver_ms: [60, 60, 60, 60, 60] },
    ]);
  });

  it("shows a missed warm-up without scoring it", async () => {
    const { deps } = field({ [A]: { ms: 30 } });
    const { events, warmup } = signed(5);
    const [run] = await raceAll([A], events, warmup, deps);
    const missedWarmup = { ...run, warmup: { n: 0, writeMs: 30, deliverMs: null, ok: false, message: "" } };
    const lane = raceTrack([{ run: missedWarmup, done: true }], 5).lanes[0];
    expect(lane.warmup).toBe("missed");
    expect(lane.missed).toBe(0);
    expect(lane.delivered).toBe(5);
    expect(raceLeader([{ run: missedWarmup, done: true }], 5, true)).toBe(A);
    expect(eligibleResults([missedWarmup], 5)).toHaveLength(1);
  });

  it("marks a relay that cannot connect or subscribe as not started, and does not penalize it in the race", async () => {
    const { deps, relays } = field({ [A]: { ms: 60 }, [B]: { refuseSub: true }, [C]: { open: false } });
    const { events, warmup } = signed(5);
    const seen: RaceProgress[] = [];
    const runs = await raceAll([A, B, C], events, warmup, deps, (p) => seen.push(p));
    const [a, b, c] = runs;
    expect(a.pings).toHaveLength(5);
    for (const r of [b, c]) {
      expect(r.notStarted).toBe(true);
      expect(r.pings).toEqual([]);
      expect(r.warmup).toBeNull();
      expect(seen.filter((p) => p.url === r.url).at(-1)?.stage).toBe("not-started");
    }
    expect(b.error).toMatch(/^subscription closed: auth-required/);
    expect(c.error).toBe("could not connect");
    // Its sockets are closed, and it never sent a ping.
    expect(relays.get(B)!.events).toBe(0);
    expect(relays.get(B)!.sockets.every((s) => s.closed)).toBe(true);

    const entries = runs.map((run) => ({ run, done: true }));
    const track = raceTrack(entries, 5);
    for (const lane of track.lanes.slice(1)) {
      expect(lane.notStarted).toBe(true);
      expect(lane.missed).toBe(0);
      expect(lane.totalMs).toBe(0);
      expect(lane.segments.every((s) => s.state === "pending")).toBe(true);
    }
    expect(track.anyMissed).toBe(false);
    expect(track.lanes[0].widthPct).toBe(100);
    expect(raceLeader(entries, 5, true)).toBe(A);
    expect(eligibleResults(runs, 5).map((r) => r.relay_url)).toEqual([A]);
  });

  it("still counts a scored ping that is missed on a started relay", async () => {
    const { deps } = field({ [A]: { ms: 40, drop: [3] }, [B]: { ms: 50 } });
    const { events, warmup } = signed(5);
    const runs = await raceAll([A, B], events, warmup, deps);
    const entries = runs.map((run) => ({ run, done: true }));
    expect(raceTrack(entries, 5).lanes[0].missed).toBe(1);
    expect(raceLeader(entries, 5, true)).toBe(B);
    expect(eligibleResults(runs, 5).map((r) => r.relay_url)).toEqual([B]);
  });
});
