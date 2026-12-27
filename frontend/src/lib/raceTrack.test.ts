import { describe, expect, it } from "vitest";
import { penaltyMs, raceLeader, raceTrack, type Ping, type RelayRun } from "./speedometer.ts";

const run = (url: string, deliveries: readonly (number | null)[], write = 90): RelayRun => ({
  url,
  connectMs: 10,
  readMs: 10,
  error: null,
  pings: deliveries.map((d, i): Ping => ({ n: i + 1, writeMs: write, deliverMs: d, ok: d !== null, message: "" })),
});
const done = (r: RelayRun) => ({ run: r, done: true });

describe("race track segments", () => {
  for (const n of [5, 10, 20]) {
    it(`draws one segment per attempted ping (${n})`, () => {
      const t = raceTrack([done(run("wss://a", Array(n).fill(60))), done(run("wss://b", Array(n).fill(120)))], n);
      for (const lane of t.lanes) {
        expect(lane.segments).toHaveLength(n);
        expect(lane.segments.every((s) => s.state === "delivered")).toBe(true);
      }
    });
  }

  it("makes the faster 5/5 relay's lane strictly shorter than the slower one's, the slowest filling the track", () => {
    const fast = [58, 62, 60, 67, 63];
    const slow = [110, 118, 121, 115, 126];
    const t = raceTrack([done(run("wss://fast", fast)), done(run("wss://slow", slow))], 5);
    const [f, s] = t.lanes;
    expect(f.totalMs).toBe(310);
    expect(s.totalMs).toBe(590);
    expect(f.widthPct).toBeLessThan(s.widthPct);
    expect(s.widthPct).toBeCloseTo(100);
    expect(f.widthPct).toBeCloseTo((310 / 590) * 100);
    // Each segment is proportional to its own ping, so one slow ping stands out.
    expect(f.segments.map((x) => x.ms)).toEqual(fast);
  });

  it("counts missed pings at the dynamic max duration and keeps healthy lanes readable", () => {
    const t = raceTrack(
      [done(run("wss://good", [60, 62, 58, 61, 59])), done(run("wss://drop", [40, 41, null, 39, 42])), done(run("wss://dead", [null, null, null, null, null]))],
      5,
    );
    // Slowest delivered ping is 62 ms, so the floor of 350 ms applies.
    expect(t.maxDurationMs).toBe(350);
    const [good, drop, dead] = t.lanes;
    expect(drop.segments[2]).toMatchObject({ state: "missed", ms: 350 });
    expect(drop.delivered).toBe(4);
    expect(dead.segments.every((s) => s.state === "missed")).toBe(true);
    expect(dead.totalMs).toBe(1750);
    expect(dead.widthPct).toBeCloseTo(100);
    expect(good.widthPct).toBeGreaterThan(15);
    expect(t.anyMissed).toBe(true);
  });

  it("scales the penalty from the slowest delivered ping when that is large", () => {
    expect(penaltyMs([run("wss://a", [300, 400])])).toBeCloseTo(540);
    expect(penaltyMs([run("wss://a", [null, null])])).toBe(500);
  });

  it("never treats an explicit missed delivery as delivered, but lets a legacy sample without delivery fall back to its write", () => {
    const missed = run("wss://m", [null], 20);
    const legacy: RelayRun = { ...run("wss://l", []), pings: [{ n: 1, writeMs: 80, ok: true, message: "" } as unknown as Ping] };
    const t = raceTrack([done(missed), done(legacy)], 1);
    expect(t.lanes[0].segments[0].state).toBe("missed");
    expect(t.lanes[1].segments[0]).toMatchObject({ state: "delivered", ms: 80 });
  });

  it("leaves pings not yet run pending while a relay is racing, and counts them missed once it is done", () => {
    const partial = run("wss://p", [50, 55]);
    const live = raceTrack([{ run: partial, done: false }], 5);
    expect(live.lanes[0].segments.map((s) => s.state)).toEqual(["delivered", "delivered", "pending", "pending", "pending"]);
    const finished = raceTrack([done(partial)], 5);
    expect(finished.lanes[0].segments.map((s) => s.state)).toEqual(["delivered", "delivered", "missed", "missed", "missed"]);
  });
});

describe("reliability-first leader", () => {
  it("disqualifies a relay that missed a ping even when its delivered pings were faster", () => {
    const entries = [done(run("wss://drop", [20, 20, null, 20, 20])), done(run("wss://steady", [90, 95, 92, 91, 93]))];
    expect(raceLeader(entries, 5, true)).toBe("wss://steady");
  });

  it("disqualifies a relay that finished without attempting every ping", () => {
    const entries = [done(run("wss://short", [20, 20])), done(run("wss://full", [90, 95, 92, 91, 93]))];
    expect(raceLeader(entries, 5, true)).toBe("wss://full");
  });

  it("returns no leader when no relay delivered every ping", () => {
    expect(raceLeader([done(run("wss://a", [20, null])), done(run("wss://b", [null, null]))], 2, true)).toBeNull();
  });

  it("breaks a p50 tie by the lowest total completion time", () => {
    const entries = [done(run("wss://spiky", [50, 50, 50, 50, 200])), done(run("wss://even", [50, 50, 50, 50, 55]))];
    expect(raceLeader(entries, 5, true)).toBe("wss://even");
  });

  it("lets a relay still racing lead on the pings so far, unless it has already missed one", () => {
    expect(raceLeader([{ run: run("wss://a", [40, 42]), done: false }, { run: run("wss://b", [80]), done: false }], 5, false)).toBe("wss://a");
    expect(raceLeader([{ run: run("wss://a", [40, null]), done: false }, { run: run("wss://b", [80]), done: false }], 5, false)).toBe("wss://b");
  });
});
