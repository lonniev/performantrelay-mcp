import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const html = readFileSync(resolve(__dirname, "../index.html"), "utf8");

describe("index.html", () => {
  it("names PerformantRelay and its public URL for link previews", () => {
    expect(html).toContain("<title>PerformantRelay</title>");
    expect(html).toContain('property="og:site_name" content="PerformantRelay"');
    expect(html).toContain('property="og:url" content="https://performantrelay.tollbooth-dpyc.com"');
    expect(html).toContain("100-sat trial");
    expect(html).not.toMatch(/agentic/i);
  });
});
