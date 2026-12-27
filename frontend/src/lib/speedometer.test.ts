import { describe, expect, it } from "vitest";
import { summarize } from "./speedometer.ts";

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
});
