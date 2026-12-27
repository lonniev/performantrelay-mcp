/**
 * A race the MCP ran, shown on the Race Track.
 *
 * The MCP runs it from its own host and answers once it is over, so the
 * console replays it at the pace it was measured: each lane shows its
 * warm-up, then each scored ping after that ping's own round trip. Every
 * observer replays the same figures.
 */

import type { RaceLane, RacePing } from "./relay.ts";
import type { Ping, RaceStage, RelayRun } from "./speedometer.ts";

const ping = (p: RacePing): Ping => ({ n: p.n, writeMs: p.write_ms, deliverMs: p.deliver_ms, ok: p.ok, message: p.message });

export function laneRun(lane: RaceLane): RelayRun {
  return {
    url: lane.url,
    connectMs: lane.connect_ms,
    readMs: lane.read_ms,
    error: lane.error,
    notStarted: lane.not_started,
    warmup: lane.warmup ? ping(lane.warmup) : null,
    pings: lane.pings.map(ping),
  };
}

/** The longest one ping takes in a replay, so a 5 s miss does not stall the track. */
export const REPLAY_PING_CAP_MS = 800;

export type ReplayFrame = (url: string, run: RelayRun, stage: RaceStage) => void;

/** A missed ping waited out its whole timeout, so it replays at the cap. */
const replayMs = (p: Ping) => Math.min(REPLAY_PING_CAP_MS, p.deliverMs ?? REPLAY_PING_CAP_MS);

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Replays a finished race's runs: not-started lanes at once, every other lane
 * from the line, revealing its warm-up and then each ping in turn.
 */
export async function replayRace(runs: readonly RelayRun[], onFrame: ReplayFrame, sleep = sleepMs): Promise<void> {
  const steps: { at: number; run: RelayRun; shown: number }[] = [];
  for (const run of runs) {
    if (run.notStarted) {
      onFrame(run.url, run, "not-started");
      continue;
    }
    onFrame(run.url, { ...run, warmup: null, pings: [] }, "ready");
    let at = run.warmup ? replayMs(run.warmup) : 0;
    steps.push({ at, run, shown: 0 });
    for (const [i, p] of run.pings.entries()) {
      at += replayMs(p);
      steps.push({ at, run, shown: i + 1 });
    }
  }
  steps.sort((a, b) => a.at - b.at);
  let now = 0;
  for (const { at, run, shown } of steps) {
    if (at > now) await sleep(at - now);
    now = at;
    const stage: RaceStage = shown === run.pings.length ? "done" : shown === 0 ? "warmup" : "ping";
    onFrame(run.url, { ...run, pings: run.pings.slice(0, shown) }, stage);
  }
}
