import { beforeEach, describe, expect, it, vi } from "vitest";

const callTool = vi.fn();
vi.mock("@tollbooth-dpyc/web", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web")>("@tollbooth-dpyc/web");
  return { ...actual, callTool: (...args: unknown[]) => callTool(...args) };
});

const relay = await import("./relay.ts");

describe("relay tools", () => {
  beforeEach(() => callTool.mockReset());

  it("purchases by sats alone, under the short tool name", async () => {
    callTool.mockResolvedValue({ success: true, sats_purchased: 100, grant_id: "pr-1", already_applied: false });
    await relay.purchaseRelayUsage(100);
    expect(callTool).toHaveBeenCalledWith("purchase_relay_usage", { sats: 100 });
  });

  it("sends a registration with its proof event", async () => {
    callTool.mockResolvedValue({ success: true, pubkey: "ab", registered: true });
    await relay.registerRelayPubkey("npub1x", { id: "e" });
    expect(callTool).toHaveBeenCalledWith("register_relay_pubkey", { pubkey: "npub1x", proof_event: { id: "e" } });
  });

  it("throws the tool's own refusal", async () => {
    callTool.mockResolvedValue({ success: false, error: "sats must be between 100 and 1,000,000" });
    await expect(relay.purchaseRelayUsage(5)).rejects.toThrow("sats must be between 100 and 1,000,000");
  });

  it("reads metrics as a best-effort public call", async () => {
    callTool.mockResolvedValue({ success: true, policy: [] });
    await relay.getRelayMetrics();
    expect(callTool).toHaveBeenCalledWith("get_relay_metrics", {}, { bestEffort: true });
  });

  it("validates amounts and prices events", () => {
    expect(relay.validPurchase(100)).toBe(true);
    expect(relay.validPurchase(99)).toBe(false);
    expect(relay.validPurchase(1_000_001)).toBe(false);
    expect(relay.validPurchase(150.5)).toBe(false);
    expect(relay.eventsFor(1000, 10)).toBe(100_000);
    expect(relay.eventsFor(1000, 0)).toBeNull();
  });
});
