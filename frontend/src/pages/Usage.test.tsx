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
    expect(await screen.findByText("Buys about 10,000 billed event publishes on wss://performant.tollbooth-dpyc.org.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Trial/ })).toHaveAttribute("aria-pressed", "true");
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
    await screen.findByText("Buys about 10,000 billed event publishes on wss://performant.tollbooth-dpyc.org.");
    fireEvent.click(screen.getByRole("button", { name: /Steady/ }));
    fireEvent.click(screen.getByRole("button", { name: "Purchase 1,000 sats" }));
    expect(await screen.findByText("Added 1,000 sats of relay usage.")).toHaveAttribute("role", "status");
    expect(purchaseRelayUsage).toHaveBeenCalledWith(1000);
    await waitFor(() => expect(checkRelayStatus).toHaveBeenCalledTimes(2));
    expect(refreshBalance).toHaveBeenCalledOnce();
  });

  it("shows the server's refusal", async () => {
    vi.mocked(purchaseRelayUsage).mockRejectedValue(new Error("Insufficient balance"));
    show();
    await screen.findByText("Buys about 10,000 billed event publishes on wss://performant.tollbooth-dpyc.org.");
    fireEvent.click(screen.getByRole("button", { name: "Purchase 100 sats" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Insufficient balance");
  });
});

const funded: RelayAccount = {
  ...unfunded,
  funded: true,
  status: "active",
  remaining_sats: 100,
  estimated_events_remaining: 10_000,
  purchased_sats: 500,
  events_billed: 40_000,
};

describe("Usage clarity", () => {
  it("draws four thematic tranche cards with sats and event volume", async () => {
    vi.mocked(checkRelayStatus).mockResolvedValue(funded);
    const { container } = show();
    await screen.findByTestId("relay-budget");
    const cards = [...container.querySelectorAll(".tranche-card")];
    expect(cards.map((c) => c.getAttribute("data-tranche"))).toEqual(["100", "1000", "10000", "custom"]);
    expect(cards.map((c) => c.querySelector("svg[data-art]")?.getAttribute("data-art"))).toEqual([
      "trial",
      "steady",
      "turbo",
      "custom",
    ]);
    expect(cards[1]).toHaveTextContent("1,000 sats");
    expect(cards[1]).toHaveTextContent("≈ 100,000 events");
    expect(cards[2]).toHaveTextContent("≈ 1,000,000 events");
    fireEvent.click(cards[3]);
    expect(cards[3]).toHaveAttribute("aria-pressed", "true");
    expect(cards[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("explains the three steps from Credits to publishing", async () => {
    show();
    const flow = await screen.findByTestId("usage-flow");
    expect(flow).toHaveTextContent("Top up Tollbooth Credits");
    expect(flow).toHaveTextContent("Buy a relay usage tranche");
    expect(flow).toHaveTextContent("Publish on PerformantRelay");
    expect(flow).toHaveTextContent("wss://performant.tollbooth-dpyc.org");
  });

  it("separates the relay event budget from the Tollbooth Credits wallet", async () => {
    vi.mocked(checkRelayStatus).mockResolvedValue(funded);
    show();
    const budget = await screen.findByTestId("relay-budget");
    expect(budget).toHaveTextContent("Relay event budget");
    expect(budget).toHaveTextContent("≈ 10,000 events left");
    expect(budget).toHaveTextContent("Consumed");
    expect(budget).toHaveTextContent("400 sats");
    expect(budget).toHaveTextContent("Tollbooth Credits wallet");
    expect(budget).toHaveTextContent("5,000 sats");
    const meter = screen.getByRole("meter", { name: "Relay event budget" });
    expect(meter).toHaveAttribute("aria-valuenow", "20");
    expect(screen.getByRole("link", { name: "Top up Credits" })).toHaveAttribute("href", "/wallet");
  });
});
