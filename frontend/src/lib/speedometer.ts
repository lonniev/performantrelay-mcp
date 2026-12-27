/**
 * A head-to-head race between relays, run from this browser over real
 * WebSockets. Every figure is a round trip:
 *
 *   connect   socket open
 *   read      REQ → EOSE on a fresh subscription
 *   write     EVENT → OK, on the publisher socket
 *   deliver   EVENT sent → the same event arriving on a second, subscriber
 *             socket that is listening for it
 *
 * The subscriber is its own connection, as a real recipient's would be, and
 * its filter is built from the pings themselves: kind 24133, their author,
 * and the npub named in their p tag.
 *
 * Probes are kind 24133 (NIP-46) addressed to the signed-in patron: ephemeral,
 * so no relay stores them. PerformantRelay admits them two ways:
 *
 *   - the author is the patron or one of its registered child keys: billed to
 *     the patron, like any other event;
 *   - otherwise, a counterparty reply whose p tag names an active patron (and
 *     is not the author): accepted without billing.
 *
 * So a browser that holds no key of the patron's (signed in by DM through
 * Pricing Studio, on an iPad with no NIP-07 extension) can still race, by
 * signing with a throwaway key made for the race and naming the patron.
 */

import type { EventTemplate, VerifiedEvent } from "nostr-tools";
import type { RaceResult } from "./relay.ts";
import { percentile } from "./stats.ts";

export const PROBE_KIND = 24133;
export const PUBLIC_RELAYS = ["wss://relay.snort.social", "wss://offchain.pub", "wss://relay.primal.net"] as const;
export const DEFAULT_PINGS = 5;
export const TIMEOUT_MS = 5000;

export interface Ping {
  n: number;
  writeMs: number | null;
  deliverMs: number | null;
  ok: boolean;
  message: string;
}

export interface RelayRun {
  url: string;
  connectMs: number | null;
  readMs: number | null;
  pings: Ping[];
  error: string | null;
}

export interface RelaySummary {
  url: string;
  connectMs: number | null;
  readMs: number | null;
  writeP50: number | null;
  writeP95: number | null;
  deliverP50: number | null;
  deliverP95: number | null;
  /** Share of pings both accepted and delivered back, 0–100. */
  successPct: number;
}

/** Where one relay is in its race, reported as it happens. */
export type RaceStage = "connecting" | "connected" | "subscribed" | "ping" | "done";

export interface RaceProgress {
  url: string;
  stage: RaceStage;
  /** A snapshot of the run so far; safe for the caller to keep. */
  run: RelayRun;
  total: number;
}

export type ProgressListener = (progress: RaceProgress) => void;

type SocketLike = Pick<WebSocket, "send" | "close" | "readyState"> & {
  onopen: ((ev: Event) => unknown) | null;
  onmessage: ((ev: MessageEvent) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  onclose: ((ev: CloseEvent) => unknown) | null;
};

export interface RaceDeps {
  socket: (url: string) => SocketLike;
  now: () => number;
  timeoutMs: number;
}

const browserDeps = (): RaceDeps => ({
  socket: (url) => new WebSocket(url) as SocketLike,
  now: () => performance.now(),
  timeoutMs: TIMEOUT_MS,
});

export function probeTemplate(
  pubkeyHex: string,
  n: number,
  createdAt = Math.floor(Date.now() / 1000),
  recipientHex = pubkeyHex,
): EventTemplate {
  return {
    kind: PROBE_KIND,
    created_at: createdAt,
    tags: [["p", recipientHex]],
    content: `performantrelay speedometer ping ${n} ${crypto.randomUUID()}`,
  };
}

/**
 * The subscriber's filter for these pings: their kind, their author, and every
 * npub their p tags name. When a throwaway key signs, the author and the
 * recipient differ, so the recipient is read from the events, never assumed
 * to be the author.
 */
export function subscriberFilter(events: readonly VerifiedEvent[]): Record<string, unknown> {
  const authors = [...new Set(events.map((e) => e.pubkey))];
  const recipients = [
    ...new Set(events.flatMap((e) => e.tags.filter((t) => t[0] === "p" && typeof t[1] === "string").map((t) => t[1]))),
  ];
  const filter: Record<string, unknown> = {
    kinds: [PROBE_KIND],
    authors,
    since: Math.min(...events.map((e) => e.created_at)) - 5,
  };
  if (recipients.length > 0) filter["#p"] = recipients;
  return filter;
}

/** NIP-01: does `event` match `filter`? Used by tests and the fake relay. */
export function matchesFilter(event: Pick<VerifiedEvent, "pubkey" | "kind" | "created_at" | "tags">, filter: Record<string, unknown>): boolean {
  const list = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : null);
  const authors = list(filter.authors);
  if (authors && !authors.includes(event.pubkey)) return false;
  const kinds = list(filter.kinds);
  if (kinds && !kinds.includes(event.kind)) return false;
  if (typeof filter.since === "number" && event.created_at < filter.since) return false;
  if (typeof filter.until === "number" && event.created_at > filter.until) return false;
  for (const [key, values] of Object.entries(filter)) {
    if (!/^#[a-zA-Z]$/.test(key) || !Array.isArray(values)) continue;
    const name = key[1];
    if (!event.tags.some((t) => t[0] === name && values.includes(t[1]))) return false;
  }
  return true;
}

interface Arrival {
  msg: unknown[] | null;
  /** Clock reading when the frame arrived, not when it was read. */
  at: number;
}

/** Waits for the first relay frame matching `pick`, or a null frame after the timeout. */
class Inbox {
  private waiters: { pick: (msg: unknown[]) => boolean; done: (a: Arrival) => void }[] = [];

  constructor(private readonly now: () => number) {}

  push(msg: unknown[]): void {
    const i = this.waiters.findIndex((w) => w.pick(msg));
    if (i >= 0) this.waiters.splice(i, 1)[0].done({ msg, at: this.now() });
  }

  next(pick: (msg: unknown[]) => boolean, timeoutMs: number): Promise<Arrival> {
    return new Promise((resolve) => {
      const waiter = {
        pick,
        done: (a: Arrival) => {
          clearTimeout(timer);
          resolve(a);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve({ msg: null, at: this.now() });
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  failAll(): void {
    for (const w of this.waiters.splice(0)) w.done({ msg: null, at: this.now() });
  }
}

interface Link {
  ws: SocketLike;
  inbox: Inbox;
}

async function openLink(url: string, deps: RaceDeps): Promise<Link | null> {
  const inbox = new Inbox(deps.now);
  let ws: SocketLike;
  try {
    ws = deps.socket(url);
  } catch {
    return null;
  }
  const opened = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), deps.timeoutMs);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve(true);
    };
    ws.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
  });
  if (!opened) {
    ws.close();
    return null;
  }
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (Array.isArray(msg)) inbox.push(msg);
    } catch {
      /* not a relay frame */
    }
  };
  ws.onclose = () => inbox.failAll();
  return { ws, inbox };
}

const snapshot = (run: RelayRun): RelayRun => ({ ...run, pings: run.pings.map((p) => ({ ...p })) });

/**
 * Races one relay: a subscriber socket listens for the pings, then a publisher
 * socket sends them one at a time. `onProgress` hears every step.
 */
export async function raceRelay(
  url: string,
  events: readonly VerifiedEvent[],
  deps?: RaceDeps,
  onProgress?: ProgressListener,
): Promise<RelayRun> {
  deps ??= browserDeps();
  const run: RelayRun = { url, connectMs: null, readMs: null, pings: [], error: null };
  const total = events.length;
  const report = (stage: RaceStage) => {
    try {
      onProgress?.({ url, stage, run: snapshot(run), total });
    } catch {
      /* a listener's error must not stop the race */
    }
  };
  const finish = (links: (Link | null)[]) => {
    for (const l of links) l?.ws.close();
    report("done");
    return run;
  };

  report("connecting");
  const t0 = deps.now();
  // Subscriber first, so it is listening before anything is published.
  const [subscriber, publisher] = await Promise.all([openLink(url, deps), openLink(url, deps)]);
  if (!subscriber || !publisher) return { ...finish([subscriber, publisher]), error: "could not connect" };
  run.connectMs = deps.now() - t0;
  report("connected");

  const sub = `speed-${Math.random().toString(36).slice(2, 10)}`;
  const readStart = deps.now();
  const eoseP = subscriber.inbox.next((m) => (m[0] === "EOSE" || m[0] === "CLOSED") && m[1] === sub, deps.timeoutMs);
  subscriber.ws.send(JSON.stringify(["REQ", sub, subscriberFilter(events)]));
  const eose = await eoseP;
  if (eose.msg?.[0] === "EOSE") run.readMs = eose.at - readStart;
  else run.error = eose.msg ? `subscription closed: ${String(eose.msg[2] ?? "")}` : "no EOSE";
  report("subscribed");

  for (const [i, event] of events.entries()) {
    const sent = deps.now();
    const okP = publisher.inbox.next((m) => m[0] === "OK" && m[1] === event.id, deps.timeoutMs);
    const backP = subscriber.inbox.next(
      (m) => m[0] === "EVENT" && m[1] === sub && (m[2] as { id?: string } | undefined)?.id === event.id,
      deps.timeoutMs,
    );
    publisher.ws.send(JSON.stringify(["EVENT", event]));
    const ok = await okP;
    const accepted = ok.msg?.[2] === true;
    // A refused event is never delivered; don't sit out the timeout for it.
    const back = accepted ? await backP : { msg: null, at: ok.at };
    run.pings.push({
      n: i + 1,
      writeMs: ok.msg ? ok.at - sent : null,
      deliverMs: back.msg ? back.at - sent : null,
      ok: accepted && back.msg !== null,
      message: ok.msg ? String(ok.msg[3] ?? "") : "no OK",
    });
    report("ping");
  }
  subscriber.ws.send(JSON.stringify(["CLOSE", sub]));
  return finish([subscriber, publisher]);
}

export function summarize(run: RelayRun): RelaySummary {
  const writes = run.pings.flatMap((p) => (p.writeMs === null ? [] : [p.writeMs]));
  const delivers = run.pings.flatMap((p) => (p.deliverMs === null ? [] : [p.deliverMs]));
  const good = run.pings.filter((p) => p.ok).length;
  return {
    url: run.url,
    connectMs: run.connectMs,
    readMs: run.readMs,
    writeP50: percentile(writes, 50),
    writeP95: percentile(writes, 95),
    deliverP50: percentile(delivers, 50),
    deliverP95: percentile(delivers, 95),
    successPct: run.pings.length ? Math.round((good / run.pings.length) * 100) : 0,
  };
}

/**
 * The relay with the lowest full round-trip p50 (publish -> subscriber delivery)
 * among those that delivered every ping. A relay with no deliveries
 * (deliverP50 null) can never lead, however fast its writes were.
 */
export function leader(summaries: readonly RelaySummary[]): string | null {
  const clean = summaries.filter((s) => s.successPct === 100 && s.deliverP50 !== null);
  if (clean.length === 0) return null;
  return clean.reduce((a, b) => ((b.deliverP50 as number) < (a.deliverP50 as number) ? b : a)).url;
}

/**
 * Race Track segments: one per attempted ping, sized by that ping's round trip.
 *
 *   delivered  the ping came back on the subscriber socket: its delivery time
 *   missed     the ping was refused, timed out, or never ran: a max-duration penalty
 *   pending    not finished yet while the race is still running: not drawn
 */
export type SegmentState = "delivered" | "missed" | "pending";

export interface TrackSegment {
  n: number;
  state: SegmentState;
  /** Milliseconds this segment stands for; 0 while pending. */
  ms: number;
}

export interface TrackLane {
  url: string;
  segments: TrackSegment[];
  /** Sum of the drawn segments, penalties included. */
  totalMs: number;
  /** Lane length as a share of the longest lane, 0–100. */
  widthPct: number;
  delivered: number;
  missed: number;
  attempted: number;
  done: boolean;
}

export interface RaceTrackModel {
  lanes: TrackLane[];
  maxDurationMs: number;
  anyMissed: boolean;
}

/** Penalty floor and fallback, in ms, so a race of very fast pings still shows a visible missed segment. */
export const PENALTY_FLOOR_MS = 350;
export const PENALTY_FALLBACK_MS = 500;

type MaybePing = Ping & { deliverMs?: number | null };

/**
 * The round trip a delivered ping is drawn with. A legacy or in-flight sample
 * that has no delivery field at all falls back to its write; an explicit null
 * delivery is a miss and never counts as delivered.
 */
export function deliveredMs(p: MaybePing): number | null {
  if (typeof p.deliverMs === "number" && Number.isFinite(p.deliverMs)) return p.deliverMs;
  if (p.deliverMs === undefined && p.ok && typeof p.writeMs === "number") return p.writeMs;
  return null;
}

/**
 * The penalty charged to each missed ping: 1.35x the slowest delivered ping in
 * the whole race (at least 350 ms), so a relay that drops pings is pushed to
 * the right edge without crushing the healthy lanes into slivers, as a raw
 * 5 s timeout would. With no deliveries anywhere, 500 ms.
 */
export function penaltyMs(runs: readonly RelayRun[]): number {
  const delivered = runs.flatMap((r) => r.pings.flatMap((p) => {
    const ms = deliveredMs(p);
    return ms === null ? [] : [ms];
  }));
  if (delivered.length === 0) return PENALTY_FALLBACK_MS;
  return Math.max(Math.max(...delivered) * 1.35, PENALTY_FLOOR_MS);
}

export function raceTrack(
  entries: readonly { run: RelayRun; done: boolean }[],
  attempted: number,
): RaceTrackModel {
  const maxDurationMs = penaltyMs(entries.map((e) => e.run));
  let anyMissed = false;
  const lanes: TrackLane[] = entries.map(({ run, done }) => {
    const segments: TrackSegment[] = [];
    for (let i = 0; i < attempted; i++) {
      const p = run.pings[i];
      const ms = p ? deliveredMs(p) : null;
      if (p && ms !== null) segments.push({ n: i + 1, state: "delivered", ms });
      else if (p || done) segments.push({ n: i + 1, state: "missed", ms: maxDurationMs });
      else segments.push({ n: i + 1, state: "pending", ms: 0 });
    }
    const delivered = segments.filter((s) => s.state === "delivered").length;
    const missed = segments.filter((s) => s.state === "missed").length;
    if (missed > 0) anyMissed = true;
    const totalMs = segments.reduce((a, s) => a + s.ms, 0);
    return { url: run.url, segments, totalMs, widthPct: 0, delivered, missed, attempted, done };
  });
  const longest = Math.max(0, ...lanes.map((l) => l.totalMs));
  for (const l of lanes) l.widthPct = longest > 0 ? (l.totalMs / longest) * 100 : 0;
  return { lanes, maxDurationMs, anyMissed };
}

/**
 * Reliability first, then responsiveness. A relay that missed any ping (or,
 * once finished, delivered fewer than it attempted) can never lead or win.
 * Among relays that delivered every ping so far, the lowest full round-trip
 * p50 leads; a tie goes to the lowest total completion time.
 */
export function raceLeader(
  entries: readonly { run: RelayRun; done: boolean }[],
  attempted: number,
  finished: boolean,
): string | null {
  const eligible = entries.flatMap(({ run, done }) => {
    if (run.pings.some((p) => deliveredMs(p) === null)) return [];
    if ((finished || done) && run.pings.length < attempted) return [];
    const s = summarize(run);
    if (s.deliverP50 === null || run.pings.length === 0) return [];
    const total = run.pings.reduce((a, p) => a + (deliveredMs(p) ?? 0), 0);
    return [{ url: run.url, p50: s.deliverP50, total }];
  });
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => a.p50 - b.p50 || a.total - b.total);
  return eligible[0].url;
}

/**
 * What a finished race can put on the leaderboard: only relays that delivered
 * every attempted ping, each with the round trip of every ping so the relay
 * recomputes p50 itself rather than trusting one.
 */
export function eligibleResults(runs: readonly RelayRun[], attempted: number): RaceResult[] {
  return runs.flatMap((run) => {
    const ms = run.pings.map((p) => (typeof p.deliverMs === "number" && Number.isFinite(p.deliverMs) ? p.deliverMs : null));
    if (run.pings.length !== attempted || ms.some((m) => m === null)) return [];
    return [{ relay_url: run.url, attempted, deliver_ms: ms as number[] }];
  });
}
