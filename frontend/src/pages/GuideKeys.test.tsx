import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { registerPerformantRelay } from "../i18n/index.ts";
import type { RelayAccount } from "../lib/relay.ts";
import Guide from "./Guide.tsx";
import Keys from "./Keys.tsx";
import Overview from "./Overview.tsx";

vi.mock("../lib/relay.ts", async () => {
  const actual = await vi.importActual<typeof import("../lib/relay.ts")>("../lib/relay.ts");
  return { ...actual, checkRelayStatus: vi.fn(), getRelayMetrics: vi.fn() };
});

import { checkRelayStatus, getRelayMetrics } from "../lib/relay.ts";

vi.mock("@tollbooth-dpyc/web/react", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web/react")>("@tollbooth-dpyc/web/react");
  return {
    ...actual,
    useSession: () => ({ signedIn: true, npub: "npub1d999638gqpn8c594teklxtxva0uvxdng80q3ycyqvldjdl457c7qcrq64z", signOut: vi.fn() }),
  };
});

await registerPerformantRelay();

const account: RelayAccount = {
  success: true,
  relay_url: "wss://performant.tollbooth-dpyc.org",
  funded: true,
  status: "active",
  remaining_sats: 100,
  estimated_events_remaining: 10_000,
  events_billed: 0,
  purchased_sats: 100,
  child_keys: [],
  msats_per_event: 10,
};

describe("Tutorial page", () => {
  it("walks the PerformantRelay journey in order", () => {
    render(
      <MemoryRouter>
        <Guide />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Tutorial" })).toBeInTheDocument();
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles.slice(0, 6)).toEqual([
      "Sign in with your npub",
      "Top up Tollbooth Credits",
      "Buy a relay usage tranche",
      "Authorize service keys (optional)",
      "Point your client or agent at the relay",
      "Benchmark with the Speedometer",
    ]);
    expect(screen.getByRole("link", { name: "Check the live SLA" })).toHaveAttribute("href", "/sla");
    expect(screen.getByText("Live tutorial")).toBeInTheDocument();
  });
});

describe("Keys page", () => {
  it("explains what Keys configures", async () => {
    vi.mocked(checkRelayStatus).mockResolvedValue(account);
    render(
      <MemoryRouter>
        <Keys />
      </MemoryRouter>,
    );
    const explainer = await screen.findByTestId("keys-explainer");
    expect(explainer).toHaveTextContent("accepts paid writes only from pubkeys authorized on this page");
    expect(explainer).toHaveTextContent("Your primary npub");
    expect(explainer).toHaveTextContent("Service keys (optional)");
  });
});

describe("Overview", () => {
  it("uses the Use Case #6 banner and shows the signed-in relay budget", async () => {
    vi.mocked(checkRelayStatus).mockResolvedValue(account);
    vi.mocked(getRelayMetrics).mockRejectedValue(new Error("down"));
    const { container } = render(
      <MemoryRouter>
        <Overview signedIn />
      </MemoryRouter>,
    );
    expect(container.querySelector(".hero-picture")).toHaveAttribute("src", "/images/use-cases/approval.webp");
    expect(await screen.findByTestId("relay-budget")).toHaveTextContent("Relay event budget");
    expect(await screen.findByTestId("metrics-unreachable")).toBeInTheDocument();
  });

  it("does not ask for the relay account while signed out", async () => {
    vi.mocked(checkRelayStatus).mockClear();
    vi.mocked(getRelayMetrics).mockResolvedValue({
      success: true,
      relay_url: "wss://performant.tollbooth-dpyc.org",
      accept_latency_p50_ms: null,
      accept_latency_p95_ms: null,
      latency_samples: 0,
      uptime_seconds: 10,
      started_at: 1,
      active_sockets: 0,
      events: { accepted: 0, billed: 0, inbound_unbilled: 0, rejected: 0 },
      stored_events: 0,
      accounts: 0,
      msats_per_event: 10,
      sats_per_1000_events: 10,
      policy: [],
    });
    render(
      <MemoryRouter>
        <Overview signedIn={false} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId("metrics-pending")).toHaveTextContent("wake window");
    expect(checkRelayStatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId("relay-budget")).toBeNull();
  });
});
