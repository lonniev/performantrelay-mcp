/**
 * The Speedometer's race model, for the console. The race itself runs on the
 * MCP (performantrelay_run_race, src/performantrelay_mcp/race.py); this module
 * holds what the console shows of it: each relay's run, its summary, the
 * leader, and the segmented Race Track (raceTrack, raceLeader). Every figure is a round trip:
 *
 *   connect   socket open
 *   read      REQ → EOSE on a fresh subscription
 *   write     EVENT → OK, on the publisher socket
 *   deliver   EVENT sent → the same event arriving on a second, subscriber
 *             socket that is listening for it
 *
 * Connections and one warm-up ping happen before the timed race and are not
 * scored. A relay that could not get ready is marked not started.
 */

import { percentile } from "./stats.ts";

export const PUBLIC_RELAYS = ["wss://relay.snort.social", "wss://offchain.pub", "wss://relay.primal.net"] as const;
export const DEFAULT_PINGS = 5;
/** The ping counts a race offers, as performantrelay_run_race and the leaderboard accept them. */
export const PING_COUNTS = [5, 10, 20] as const;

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
  /** The scored pings only: steady-state round trips on the warm connection. */
  pings: Ping[];
  error: string | null;
  /**
   * The one warm-up ping sent on the warm connection before the scored pings.
   * Shown, never scored: it is not in `pings`.
   */
  warmup?: Ping | null;
  /** True when the relay could not connect and subscribe before the race, so it never started. */
  notStarted?: boolean;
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
export type RaceStage =
  /** Connected and subscribed, at the line with every other lane. */
  | "ready"
  | "warmup"
  | "ping"
  | "done"
  /** Could not connect or subscribe before the race started. */
  | "not-started";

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
 * Race Track segments: one per attempted ping, sized by that ping's round trip.
 *
 *   delivered  the ping came back on the subscriber socket: its delivery time
 *   missed     the ping was refused, timed out, or never ran: a max-duration penalty
 *   pending    not finished yet while the race is still running: not drawn
 */
export type SegmentState = "delivered" | "missed" | "pending";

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
  /** The relay could not get ready before the race, so it never started and is not penalized. */
  notStarted: boolean;
  /** The warm-up ping's round trip, shown beside the lane and never part of its length; null if it missed. */
  warmupMs: number | null;
  /** Whether the warm-up ping was sent: shown as its own marker, delivered or missed. */
  warmup: "none" | "delivered" | "missed";
}

export interface TrackSegment {
  n: number;
  state: SegmentState;
  /** Milliseconds this segment stands for; 0 while pending. */
  ms: number;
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
    const notStarted = run.notStarted === true;
    const warmupMs = run.warmup ? deliveredMs(run.warmup) : null;
    const warmup: TrackLane["warmup"] = !run.warmup ? "none" : warmupMs === null ? "missed" : "delivered";
    // A relay that never started has no pings to score or penalize: its segments stay pending.
    for (let i = 0; i < attempted; i++) {
      if (notStarted) {
        segments.push({ n: i + 1, state: "pending", ms: 0 });
        continue;
      }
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
    return { url: run.url, segments, totalMs, widthPct: 0, delivered, missed, attempted, done, notStarted, warmupMs, warmup };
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
    if (run.notStarted) return [];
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
