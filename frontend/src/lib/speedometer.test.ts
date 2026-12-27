import { finalizeEvent, generateSecretKey, getPublicKey, type VerifiedEvent } from "nostr-tools";
import { describe, expect, it } from "vitest";
import {
  eligibleResults,
  leader,
  matchesFilter,
  probeTemplate,
  PROBE_KIND,
  raceRelay,
  subscriberFilter,
  summarize,
  type RaceDeps,
  type RaceProgress,
} from "./speedometer.ts";

type Filter = Record<string, unknown>;

/**
 * A relay speaking NIP-01 over fake sockets, on a fake clock. Like a real
 * relay it fans an accepted event out only to subscriptions whose filter
 * matches it, on whichever connection holds them.
 */
class FakeRelay {
  sockets: FakeRelaySocket[] = [];
  constructor(
    readonly clock: { t: number },
    readonly opts: { latency: number; refuse?: string; deliver?: boolean; open?: boolean; echoToPublisherOnly?: boolean },
  ) {}

  broadcast(ev: VerifiedEvent, from: FakeRelaySocket) {
    if (this.opts.deliver === false) return;
    for (const s of this.sockets) {
      if (this.opts.echoToPublisherOnly && s !== from) continue;
      for (const [id, filter] of s.subs) if (matchesFilter(ev, filter)) s.reply(["EVENT", id, ev]);
    }
  }
}

class FakeRelaySocket {
  readyState = 1;
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  onclose: ((ev: CloseEvent) => unknown) | null = null;
  sent: unknown[][] = [];
  subs = new Map<string, Filter>();

  constructor(private relay: FakeRelay) {
    relay.sockets.push(this);
    setTimeout(() => (relay.opts.open === false ? this.onerror?.(new Event("error")) : this.onopen?.(new Event("open"))), 0);
  }

  reply(frame: unknown[]) {
    setTimeout(() => {
      this.relay.clock.t += this.relay.opts.latency;
      this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
    }, 0);
  }

  send(data: string) {
    const msg = JSON.parse(data) as unknown[];
    this.sent.push(msg);
    if (msg[0] === "REQ") {
      this.subs.set(msg[1] as string, msg[2] as Filter);
      this.reply(["EOSE", msg[1]]);
    }
    if (msg[0] === "EVENT") {
      const ev = msg[1] as VerifiedEvent;
      if (this.relay.opts.refuse) return this.reply(["OK", ev.id, false, this.relay.opts.refuse]);
      this.reply(["OK", ev.id, true, "ephemeral: broadcast only"]);
      this.relay.broadcast(ev, this);
    }
  }

  close() {
    this.readyState = 3;
  }
}

function deps(
  opts: ConstructorParameters<typeof FakeRelay>[1],
  relays: FakeRelay[] = [],
): RaceDeps {
  const clock = { t: 0 };
  const relay = new FakeRelay(clock, opts);
  relays.push(relay);
  return {
    socket: () => new FakeRelaySocket(relay),
    now: () => clock.t,
    timeoutMs: 50,
  };
}

/** Pings signed by the patron, addressed to itself. */
function probes(n: number): VerifiedEvent[] {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  return Array.from({ length: n }, (_, i) => finalizeEvent(probeTemplate(pk, i + 1), sk));
}

/** Pings signed by a throwaway key, addressed to the patron (DM sign-in on iPad). */
function throwawayProbes(n: number): { events: VerifiedEvent[]; author: string; patron: string } {
  const sk = generateSecretKey();
  const author = getPublicKey(sk);
  const patron = getPublicKey(generateSecretKey());
  const events = Array.from({ length: n }, (_, i) => finalizeEvent(probeTemplate(author, i + 1, undefined, patron), sk));
  return { events, author, patron };
}

const allSent = (relay: FakeRelay) => relay.sockets.flatMap((s) => s.sent);

describe("speedometer race", () => {
  it("times read, write and delivery for every ping on a healthy relay", async () => {
    const relays: FakeRelay[] = [];
    const run = await raceRelay("wss://fast.example", probes(3), deps({ latency: 4 }, relays));
    expect(run.error).toBeNull();
    expect(run.connectMs).toBe(0);
    expect(run.readMs).toBe(4);
    expect(run.pings).toHaveLength(3);
    expect(run.pings.every((p) => p.ok && p.writeMs === 4 && p.deliverMs !== null)).toBe(true);
    const req = allSent(relays[0]).find((m) => m[0] === "REQ");
    expect(req?.[2]).toMatchObject({ kinds: [PROBE_KIND] });
    expect(allSent(relays[0]).some((m) => m[0] === "CLOSE")).toBe(true);
  });

  it("listens on a separate subscriber socket, so a relay that never echoes to the publisher still counts", async () => {
    const relays: FakeRelay[] = [];
    const run = await raceRelay("wss://no-echo.example", probes(2), deps({ latency: 2 }, relays));
    expect(relays[0].sockets).toHaveLength(2);
    const [subscriber, publisher] = relays[0].sockets;
    expect(subscriber.sent.some((m) => m[0] === "REQ")).toBe(true);
    expect(subscriber.sent.some((m) => m[0] === "EVENT")).toBe(false);
    expect(publisher.sent.filter((m) => m[0] === "EVENT")).toHaveLength(2);
    expect(publisher.sent.some((m) => m[0] === "REQ")).toBe(false);
    expect(summarize(run).successPct).toBe(100);
  });

  it("subscribes with the patron's #p when a throwaway key signs, and records 100% delivered", async () => {
    const { events, author, patron } = throwawayProbes(5);
    expect(author).not.toBe(patron);
    const filter = subscriberFilter(events);
    expect(filter).toMatchObject({ kinds: [PROBE_KIND], authors: [author], "#p": [patron] });
    for (const e of events) expect(matchesFilter(e, filter)).toBe(true);
    // The old filter, #p set to the signer, is exactly what matched nothing.
    expect(matchesFilter(events[0], { ...filter, "#p": [author] })).toBe(false);

    const relays: FakeRelay[] = [];
    const run = await raceRelay("wss://performant.tollbooth-dpyc.org", events, deps({ latency: 3 }, relays));
    const req = allSent(relays[0]).find((m) => m[0] === "REQ");
    expect(req?.[2]).toMatchObject({ kinds: [PROBE_KIND], authors: [author], "#p": [patron] });
    expect(run.pings).toHaveLength(5);
    expect(run.pings.every((p) => p.ok && p.deliverMs !== null && p.deliverMs > 0)).toBe(true);
    const s = summarize(run);
    expect(s.successPct).toBe(100);
    expect(s.deliverP50).not.toBeNull();
  });

  it("records a refusal with the relay's own words", async () => {
    const run = await raceRelay(
      "wss://performant.example",
      probes(2),
      deps({ latency: 3, refuse: "blocked: pubkey not funded — purchase relay usage at performantrelay.tollbooth-dpyc.com" }),
    );
    expect(run.pings.every((p) => !p.ok)).toBe(true);
    expect(run.pings[0].message).toMatch(/^blocked: pubkey not funded/);
    expect(summarize(run).successPct).toBe(0);
  });

  it("counts accepted-but-undelivered pings as failures", async () => {
    const run = await raceRelay("wss://lossy.example", probes(2), deps({ latency: 2, deliver: false }));
    expect(run.pings.map((p) => [p.writeMs, p.deliverMs, p.ok])).toEqual([
      [2, null, false],
      [2, null, false],
    ]);
  });

  it("reports a relay it cannot reach", async () => {
    const run = await raceRelay("wss://down.example", probes(1), deps({ latency: 1, open: false }));
    expect(run.error).toBe("could not connect");
    expect(run.pings).toEqual([]);
  });

  it("streams progress as each relay connects, subscribes and finishes each ping", async () => {
    const seen: RaceProgress[] = [];
    const run = await raceRelay("wss://live.example", throwawayProbes(3).events, deps({ latency: 2 }), (p) => seen.push(p));
    expect(seen.map((p) => p.stage)).toEqual(["connecting", "connected", "subscribed", "ping", "ping", "ping", "done"]);
    expect(seen.filter((p) => p.stage === "ping").map((p) => p.run.pings.length)).toEqual([1, 2, 3]);
    expect(seen.every((p) => p.total === 3 && p.url === "wss://live.example")).toBe(true);
    // Snapshots are copies: later pings don't rewrite earlier reports.
    expect(seen[3].run.pings).toHaveLength(1);
    expect(seen.at(-1)?.run).toEqual(run);
  });
});

describe("summaries", () => {
  const ping = (n: number, w: number | null, d: number | null, ok = true) => ({ n, writeMs: w, deliverMs: d, ok, message: "" });

  it("computes p50/p95 and success share", () => {
    const s = summarize({
      url: "wss://a",
      connectMs: 10,
      readMs: 5,
      error: null,
      pings: [ping(1, 3, 6), ping(2, 5, 9), ping(3, 4, 7), ping(4, 40, null, false)],
    });
    expect(s.writeP50).toBe(4);
    expect(s.writeP95).toBe(40);
    expect(s.deliverP95).toBe(9);
    expect(s.successPct).toBe(75);
  });

  it("names the fastest full round trip among relays that delivered everything", () => {
    const base = { connectMs: 1, readMs: 1, writeP95: 1, deliverP95: 1 };
    expect(
      leader([
        { ...base, url: "wss://a", writeP50: 9, deliverP50: 30, successPct: 100 },
        { ...base, url: "wss://b", writeP50: 3, deliverP50: 10, successPct: 80 },
        { ...base, url: "wss://c", writeP50: 5, deliverP50: 20, successPct: 100 },
      ]),
    ).toBe("wss://c");
    expect(leader([])).toBeNull();
  });

  it("scores the leader by round-trip delivery, not by write, and never a relay with no deliveries", () => {
    const base = { connectMs: 1, readMs: 1, writeP95: 1, deliverP95: 1 };
    // A writes faster but its round trip is slower: B wins.
    expect(
      leader([
        { ...base, url: "wss://a", writeP50: 3, deliverP50: 40, successPct: 100 },
        { ...base, url: "wss://b", writeP50: 8, deliverP50: 25, successPct: 100 },
      ]),
    ).toBe("wss://b");
    expect(
      leader([
        { ...base, url: "wss://a", writeP50: 3, deliverP50: null, successPct: 100 },
        { ...base, url: "wss://b", writeP50: 8, deliverP50: 25, successPct: 100 },
      ]),
    ).toBe("wss://b");
    expect(leader([{ ...base, url: "wss://a", writeP50: 3, deliverP50: null, successPct: 0 }])).toBeNull();
  });

  it("submits to the leaderboard only relays that delivered every attempted ping, with each round trip", () => {
    const ping = (n: number, deliverMs: number | null, writeMs: number | null = 50) => ({
      n,
      writeMs,
      deliverMs,
      ok: deliverMs !== null,
      message: "",
    });
    const run = (url: string, pings: ReturnType<typeof ping>[]) => ({ url, connectMs: 1, readMs: 1, error: null, pings });
    const clean = run("wss://clean", [1, 2, 3, 4, 5].map((n) => ping(n, 60 + n)));
    const missed = run("wss://missed", [1, 2, 3, 4, 5].map((n) => ping(n, n === 3 ? null : 70)));
    const short = run("wss://short", [1, 2, 3, 4].map((n) => ping(n, 70)));
    // A write that was never delivered is not a round trip, however fast.
    const writeOnly = run("wss://write-only", [1, 2, 3, 4, 5].map((n) => ({ ...ping(n, null), ok: true })));
    expect(eligibleResults([clean, missed, short, writeOnly], 5)).toEqual([
      { relay_url: "wss://clean", attempted: 5, deliver_ms: [61, 62, 63, 64, 65] },
    ]);
    expect(eligibleResults([missed], 5)).toEqual([]);
  });
});
