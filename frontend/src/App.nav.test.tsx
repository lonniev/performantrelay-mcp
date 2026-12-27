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
  it("shows visitors Overview, Use Cases, Usage & Tutorial, Speedometer and SLA, in that order", async () => {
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
    expect(within(nav).getByRole("link", { name: "Usage & Tutorial" })).toHaveAttribute("href", "/usage");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByRole("link", { name: "Try it for 100 sats" })).toHaveAttribute("href", "/signin");
    expect(screen.queryByTitle("Your Tollbooth Credits wallet: sats you can turn into relay usage")).toBeNull();
  });

  it("gives patrons the seven tabs in order, no balance chips in the header, and the account menu", async () => {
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
      "/keys",
      "/speedometer",
      "/sla",
      "/wallet",
    ]);
    expect(within(nav).getByRole("link", { name: "Usage & Tutorial" })).toBeInTheDocument();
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
