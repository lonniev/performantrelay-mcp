import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerPerformantRelay } from "../i18n/index.ts";
import type { RelayAccount } from "../lib/relay.ts";
import Usage from "./Usage.tsx";

const refreshBalance = vi.fn(async () => undefined);

vi.mock("@tollbooth-dpyc/web/react", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web/react")>("@tollbooth-dpyc/web/react");
  return { ...actual, useBalance: () => ({ sats: 5000, refresh: refreshBalance }) };
});

vi.mock("../lib/relay.ts", async () => {
  const actual = await vi.importActual<typeof import("../lib/relay.ts")>("../lib/relay.ts");
  return { ...actual, checkRelayStatus: vi.fn(), purchaseRelayUsage: vi.fn() };
});

import { checkRelayStatus, purchaseRelayUsage } from "../lib/relay.ts";

await registerPerformantRelay();

const unfunded: RelayAccount = {
  success: true,
  relay_url: "wss://performant.tollbooth-dpyc.org",
  funded: false,
  status: "not_funded",
  remaining_sats: 0,
  estimated_events_remaining: 0,
  events_billed: 0,
  child_keys: [],
  msats_per_event: 10,
};

const show = (path = "/usage") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Usage />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(checkRelayStatus).mockReset().mockResolvedValue(unfunded);
  vi.mocked(purchaseRelayUsage).mockReset();
  refreshBalance.mockClear();
});

describe("Usage", () => {
  it("starts on the 100-sat trial and shows what it buys", async () => {
    show();
    expect(await screen.findByText("Buys about 10,000 billed events.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Trial · 100" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Purchase 100 sats" })).toBeEnabled();
  });

  it("preselects ?sats= and validates a custom amount", async () => {
    show("/usage?sats=2500");
    const input = await screen.findByRole("spinbutton");
    expect(input).toHaveValue(2500);
    fireEvent.change(input, { target: { value: "99" } });
    expect(screen.getByRole("button", { name: "Purchase … sats" })).toBeDisabled();
  });

  it("buys the picked tranche, then re-reads the account and the credit balance", async () => {
    vi.mocked(purchaseRelayUsage).mockResolvedValue({
      success: true,
      sats_purchased: 1000,
      grant_id: "pr-1",
      already_applied: false,
    });
    show();
    await screen.findByText("Buys about 10,000 billed events.");
    fireEvent.click(screen.getByRole("radio", { name: "1,000" }));
    fireEvent.click(screen.getByRole("button", { name: "Purchase 1,000 sats" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Added 1,000 sats of relay usage.");
    expect(purchaseRelayUsage).toHaveBeenCalledWith(1000);
    await waitFor(() => expect(checkRelayStatus).toHaveBeenCalledTimes(2));
    expect(refreshBalance).toHaveBeenCalledOnce();
  });

  it("shows the server's refusal", async () => {
    vi.mocked(purchaseRelayUsage).mockRejectedValue(new Error("Insufficient balance"));
    show();
    await screen.findByText("Buys about 10,000 billed events.");
    fireEvent.click(screen.getByRole("button", { name: "Purchase 100 sats" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Insufficient balance");
  });
});
