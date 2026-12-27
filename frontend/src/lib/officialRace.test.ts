import { describe, expect, it } from "vitest";
import { officialRun, REPLAY_PING_CAP_MS, replayOfficial } from "./officialRace.ts";
import type { OfficialLane } from "./relay.ts";
import type { RaceStage, RelayRun } from "./speedometer.ts";

const lane = (url: string, deliver: (number | null)[], over: Partial<OfficialLane> = {}): OfficialLane => ({
  url,
  not_started: false,
  error: null,
  connect_ms: 40,
  read_ms: 20,
  warmup: { n: 0, write_ms: 9, deliver_ms: 10, ok: true, message: "" },
  pings: deliver.map((ms, i) => ({ n: i + 1, write_ms: 5, deliver_ms: ms, ok: ms !== null, message: ms === null ? "timeout" : "" })),
  ...over,
});

/** Replays with a fake clock, recording when each frame lands. */
async function replay(runs: RelayRun[]) {
  let now = 0;
  const frames: { at: number; url: string; stage: RaceStage; pings: number; warmup: boolean }[] = [];
  await replayOfficial(
    runs,
    (url, run, stage) => frames.push({ at: now, url, stage, pings: run.pings.length, warmup: run.warmup !== null }),
    async (ms) => {
      now += ms;
    },
  );
  return frames;
}

describe("official race", () => {
  it("maps the MCP's lane onto the browser's run, field for field", () => {
    expect(officialRun(lane("wss://a", [30, null]))).toEqual({
      url: "wss://a",
      connectMs: 40,
      readMs: 20,
      error: null,
      notStarted: false,
      warmup: { n: 0, writeMs: 9, deliverMs: 10, ok: true, message: "" },
      pings: [
        { n: 1, writeMs: 5, deliverMs: 30, ok: true, message: "" },
        { n: 2, writeMs: 5, deliverMs: null, ok: false, message: "timeout" },
      ],
    });
  });

  it("replays each lane from the line: warm-up, then each ping after its own round trip", async () => {
    const frames = await replay([officialRun(lane("wss://a", [30, 30])), officialRun(lane("wss://b", [50, 50]))]);
    const a = frames.filter((f) => f.url === "wss://a").map(({ at, stage, pings }) => [at, stage, pings]);
    expect(a).toEqual([
      [0, "ready", 0],
      [10, "warmup", 0],
      [40, "ping", 1],
      [70, "done", 2],
    ]);
    expect(frames.filter((f) => f.url === "wss://b").at(-1)).toMatchObject({ at: 110, stage: "done", pings: 2 });
    // Frames arrive in time order across lanes.
    expect(frames.map((f) => f.at)).toEqual([...frames.map((f) => f.at)].sort((x, y) => x - y));
  });

  it("caps a missed ping's replay so a timeout does not stall the track", async () => {
    const frames = await replay([officialRun(lane("wss://a", [null], { warmup: null }))]);
    expect(frames.at(-1)).toMatchObject({ at: REPLAY_PING_CAP_MS, stage: "done", pings: 1, warmup: false });
  });

  it("shows a lane that never started at once, without replaying it", async () => {
    const down = officialRun(lane("wss://down", [], { not_started: true, error: "could not connect", warmup: null }));
    expect(await replay([down])).toEqual([{ at: 0, url: "wss://down", stage: "not-started", pings: 0, warmup: false }]);
  });
});
