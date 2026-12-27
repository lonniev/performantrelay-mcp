import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { registerPerformantRelay } from "./i18n/index.ts";

const session = { signedIn: false, npub: "", signOut: vi.fn() };

vi.mock("@tollbooth-dpyc/web/react", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web/react")>("@tollbooth-dpyc/web/react");
  return {
    ...actual,
    AppShell: ({ children, signedOut }: { children: (s: unknown) => ReactNode; signedOut?: (s: unknown) => ReactNode }) => {
      const shell = { session, gate: null, status: null };
      return session.signedIn || !signedOut ? children(shell) : signedOut(shell);
    },
    useAppShell: () => ({ session, gate: null, status: null }),
    useDebugLog: () => undefined,
    useBalance: () => ({ sats: 4321, refresh: vi.fn(async () => undefined) }),
  };
});

vi.mock("./lib/relay.ts", async () => {
  const actual = await vi.importActual<typeof import("./lib/relay.ts")>("./lib/relay.ts");
  const never = () => new Promise<never>(() => undefined);
  return { ...actual, getRelayMetrics: vi.fn(never), checkRelayStatus: vi.fn(never) };
});

vi.stubGlobal("__APP_VERSION__", "0.1.0");
vi.stubGlobal("__BUILD_COMMIT__", "test");
vi.stubGlobal("__BUILD_TIME__", "now");

await registerPerformantRelay();

describe("navigation", () => {
  it("shows visitors Overview, Use Cases, Get Started, Speedometer and SLA, in that order", async () => {
    session.signedIn = false;
    const { default: App } = await import("./App.tsx");
    render(<App />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/",
      "/use-cases",
      "/usage",
      "/speedometer",
      "/sla",
    ]);
    expect(within(nav).getByRole("link", { name: "Get Started" })).toHaveAttribute("href", "/usage");
    expect(screen.queryByTestId("account-links")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByRole("link", { name: "Try it for 100 sats" })).toHaveAttribute("href", "/signin");
    expect(screen.queryByTitle("Your Tollbooth Credits wallet: sats you can turn into relay usage")).toBeNull();
  });

  it("gives patrons the five main tabs in order, Keys and Credits beside the avatar, no balance chips in the header, and the account menu", async () => {
    session.signedIn = true;
    session.npub = "npub1test";
    vi.resetModules();
    await registerPerformantRelay();
    const { default: App } = await import("./App.tsx");
    render(<App />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/",
      "/use-cases",
      "/usage",
      "/speedometer",
      "/sla",
    ]);
    expect(within(nav).getByRole("link", { name: "Get Started" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Keys" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Credits" })).toBeNull();
    const accountLinks = screen.getByTestId("account-links");
    expect(accountLinks).toHaveAccessibleName("Account pages");
    expect(within(accountLinks).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Keys", "/keys"],
      ["Credits", "/wallet"],
    ]);
    // Right-aligned: the account links come before the avatar in the header's right slot.
    const avatar = screen.getByRole("button", { name: "Account" });
    expect(accountLinks.compareDocumentPosition(avatar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(accountLinks.parentElement).toBe(avatar.parentElement!.parentElement);
    expect(within(nav).queryByRole("link", { name: "Tutorial" })).toBeNull();
    const header = document.querySelector("header")!;
    expect(screen.queryByTitle("Your Tollbooth Credits wallet: sats you can turn into relay usage")).toBeNull();
    expect(screen.queryByTestId("relay-budget-chip")).toBeNull();
    expect(header.textContent).not.toMatch(/sats/);
    expect(within(header).getByRole("button", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Try it for 100 sats" })).toHaveAttribute("href", "/usage?sats=100");
    expect(screen.getByRole("link", { name: "Prices" })).toHaveAttribute("href", "/prices");
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
  });
});
