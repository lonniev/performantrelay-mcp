import { describe, expect, it } from "vitest";
import { barPercent, formatMs, formatUptime, percentile } from "./stats.ts";

describe("stats", () => {
  it("uses nearest-rank percentiles like the relay", () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(xs, 50)).toBe(5);
    expect(percentile(xs, 95)).toBe(10);
    expect(percentile([], 50)).toBeNull();
  });

  it("formats milliseconds and uptime compactly", () => {
    expect(formatMs(3.456)).toBe("3.5 ms");
    expect(formatMs(123.6)).toBe("124 ms");
    expect(formatMs(null)).toBe("—");
    expect(formatUptime(42 * 60)).toBe("42m");
    expect(formatUptime(5 * 3600 + 12 * 60)).toBe("5h 12m");
    expect(formatUptime(3 * 86400 + 4 * 3600)).toBe("3d 4h");
    expect(formatUptime(null)).toBe("—");
  });

  it("scales bars against the slowest figure, never invisibly thin", () => {
    expect(barPercent(50, 100)).toBe(50);
    expect(barPercent(0.1, 100)).toBe(2);
    expect(barPercent(null, 100)).toBe(0);
    expect(barPercent(300, 100)).toBe(100);
  });
});
