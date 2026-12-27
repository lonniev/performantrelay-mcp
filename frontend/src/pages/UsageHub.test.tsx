import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerPerformantRelay } from "../i18n/index.ts";
import type { RelayAccount } from "../lib/relay.ts";
import UsageHub, { hubTab } from "./UsageHub.tsx";

const session = vi.hoisted(() => ({ signedIn: true, npub: "npub1test" }));

vi.mock("@tollbooth-dpyc/web/react", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web/react")>("@tollbooth-dpyc/web/react");
  return {
    ...actual,
    useSession: () => ({ ...session, signOut: vi.fn() }),
    useBalance: () => ({ sats: 400, refresh: vi.fn(async () => undefined) }),
  };
});

vi.mock("../lib/relay.ts", async () => {
  const actual = await vi.importActual<typeof import("../lib/relay.ts")>("../lib/relay.ts");
  return { ...actual, checkRelayStatus: vi.fn() };
});

import { checkRelayStatus } from "../lib/relay.ts";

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

const show = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/usage" element={<UsageHub />} />
        <Route path="/guide" element={<UsageHub tutorial />} />
      </Routes>
    </MemoryRouter>,
  );

const current = () =>
  within(screen.getByTestId("usage-tutorial-switch"))
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page")
    .map((a) => a.textContent);

beforeEach(() => {
  session.signedIn = true;
  vi.mocked(checkRelayStatus).mockReset().mockResolvedValue(account);
});

describe("Usage & Tutorial hub", () => {
  it("picks the tab from the path, the query and the session", () => {
    expect(hubTab("/usage", null, true)).toBe("usage");
    expect(hubTab("/usage", null, false)).toBe("tutorial");
    expect(hubTab("/usage", "tutorial", true)).toBe("tutorial");
    expect(hubTab("/usage", "usage", false)).toBe("usage");
    expect(hubTab("/guide", null, true)).toBe("tutorial");
    expect(hubTab("/guide/", "usage", true)).toBe("tutorial");
  });

  it("shows Usage by default to a signed-in patron, with the switcher", async () => {
    show("/usage");
    expect(await screen.findByRole("heading", { level: 1, name: "Relay usage" })).toBeInTheDocument();
    expect(current()).toEqual(["Usage"]);
    expect(screen.getByTestId("hub-tab-tutorial")).toHaveAttribute("href", "/usage?tab=tutorial");
  });

  it("opens the Tutorial at /usage?tab=tutorial and keeps /guide working", async () => {
    const first = show("/usage?tab=tutorial");
    expect(await screen.findByRole("heading", { level: 1, name: "Tutorial" })).toBeInTheDocument();
    expect(current()).toEqual(["Tutorial"]);
    first.unmount();
    show("/guide");
    expect(await screen.findByRole("heading", { level: 1, name: "Tutorial" })).toBeInTheDocument();
    expect(current()).toEqual(["Tutorial"]);
    expect(screen.getByRole("heading", { level: 2, name: "Sign in with your npub" })).toBeInTheDocument();
  });

  it("shows visitors the Tutorial right away on /usage, and a sign-in card on the Usage tab", async () => {
    session.signedIn = false;
    const first = show("/usage");
    expect(await screen.findByRole("heading", { level: 1, name: "Tutorial" })).toBeInTheDocument();
    expect(current()).toEqual(["Tutorial"]);
    expect(checkRelayStatus).not.toHaveBeenCalled();
    first.unmount();
    show("/usage?tab=usage");
    expect(await screen.findByTestId("usage-signin")).toBeInTheDocument();
    expect(within(screen.getByTestId("usage-signin")).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(current()).toEqual(["Usage"]);
  });
});
