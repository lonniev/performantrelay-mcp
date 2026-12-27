import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { registerPerformantRelay } from "../i18n/index.ts";
import type { RelayAccount } from "../lib/relay.ts";
import Profile from "./Profile.tsx";

vi.mock("@tollbooth-dpyc/web", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web")>("@tollbooth-dpyc/web");
  return { ...actual, npubCard: vi.fn(async () => null) };
});

vi.mock("@tollbooth-dpyc/web/react", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web/react")>("@tollbooth-dpyc/web/react");
  return {
    ...actual,
    AccountPage: ({ panels }: { panels?: { you?: ReactNode } }) => <div>{panels?.you}</div>,
    NostrProfilePanel: () => null,
    useAppShell: () => ({ status: null }),
    useSession: () => ({ signedIn: true, npub: "npub1test", signOut: vi.fn() }),
    useBalance: () => ({ sats: 400, refresh: vi.fn(async () => undefined) }),
    useTour: () => undefined,
    useTourSwitch: () => ({ on: true, setOn: vi.fn() }),
    useTourReplay: () => vi.fn(),
  };
});

vi.mock("../lib/relay.ts", async () => {
  const actual = await vi.importActual<typeof import("../lib/relay.ts")>("../lib/relay.ts");
  return { ...actual, checkRelayStatus: vi.fn() };
});

import { checkRelayStatus } from "../lib/relay.ts";

vi.stubGlobal("__APP_VERSION__", "0.1.0");
vi.stubGlobal("__BUILD_COMMIT__", "test");
vi.stubGlobal("__BUILD_TIME__", "now");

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

describe("Profile balances", () => {
  it("shows the relay event budget and the Credits wallet, each linking to its page", async () => {
    vi.mocked(checkRelayStatus).mockResolvedValue(account);
    render(
      <MemoryRouter>
        <Profile />
      </MemoryRouter>,
    );
    const both = await screen.findByTestId("profile-balances");
    const relay = within(both).getByTestId("profile-relay-budget");
    expect(relay).toHaveAttribute("href", "/usage");
    expect(relay).toHaveTextContent("Relay event budget");
    expect(await within(relay).findByText("100 sats")).toBeInTheDocument();
    expect(relay).toHaveTextContent("10,000 events left");
    const credits = within(both).getByTestId("profile-credits");
    expect(credits).toHaveAttribute("href", "/wallet");
    expect(credits).toHaveTextContent("Tollbooth Credits wallet");
    expect(credits).toHaveTextContent("400 sats");
    expect(screen.getByText("Live tutorial")).toBeInTheDocument();
  });
});
