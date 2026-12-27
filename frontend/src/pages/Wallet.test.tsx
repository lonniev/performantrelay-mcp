import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { LANGUAGES, setLanguage } from "@tollbooth-dpyc/web";
import { registerPerformantRelay } from "../i18n/index.ts";
import { decorateTile, decorateTranche } from "../lib/tiles.tsx";
import WalletPage from "./Wallet.tsx";

vi.mock("@tollbooth-dpyc/web/react", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web/react")>("@tollbooth-dpyc/web/react");
  return {
    ...actual,
    useSession: () => ({ signedIn: true, npub: "npub1d999638gqpn8c594teklxtxva0uvxdng80q3ycyqvldjdl457c7qcrq64z", signOut: vi.fn() }),
  };
});

await registerPerformantRelay();

const show = () =>
  render(
    <MemoryRouter initialEntries={["/wallet"]}>
      <WalletPage />
    </MemoryRouter>,
  );

const tranche = (amount_sats: number) => ({ id: `t-${amount_sats}`, amount_sats, remaining_sats: amount_sats, expires_at: null, created_at: null });

describe("Credits page", () => {
  it("explains buying tranches, spending them on Nostr capacity, using it and replenishing", () => {
    show();
    expect(screen.getByRole("heading", { level: 1, name: "Tollbooth credits" })).toBeInTheDocument();
    expect(screen.getByText(/Buy a credit tranche here with Lightning/)).toBeInTheDocument();
    const flow = screen.getByTestId("credits-flow");
    const steps = within(flow).getAllByRole("listitem").filter((li) => !li.classList.contains("flow-arrow"));
    expect(steps.map((li) => li.querySelector("p")?.textContent)).toEqual([
      "1.Buy a credit tranche",
      "2.Buy Nostr event capacity",
      "3.Post and read Nostr events",
      "4.Replenish any time",
    ]);
    expect(within(flow).getByRole("link", { name: "Buy Nostr event capacity" })).toHaveAttribute("href", "/usage");
    expect(within(flow).getByText(/Billed publishes draw it down; reads and replies to you ride along unbilled\./)).toHaveTextContent(
      "wss://performant.tollbooth-dpyc.org",
    );
    expect(within(flow).getByText(/let your agent replenish over MCP/)).toBeInTheDocument();
  });

  it("names the Lightning top-up tiles with the signal ladder", async () => {
    show();
    for (const name of ["Spark", "Ping", "Beacon", "Relay", "Constellation"]) {
      expect(await screen.findByText(name)).toBeInTheDocument();
    }
  });
});

describe("wallet tile decoration", () => {
  it("labels each preset amount and leaves unknown amounts plain", () => {
    expect([100, 500, 1_000, 5_000, 25_000].map((n) => decorateTile(n)?.name)).toEqual([
      "Spark",
      "Ping",
      "Beacon",
      "Relay",
      "Constellation",
    ]);
    expect(decorateTile(250)).toBeUndefined();
    expect(decorateTile(100)?.mark).toBeTruthy();
  });

  it("gives active tranches bought at a preset the same name", () => {
    expect(decorateTranche(tranche(5_000))?.name).toBe("Relay");
    expect(decorateTranche(tranche(750))).toBeUndefined();
  });

  it("translates the labels and steps in every language", async () => {
    for (const { code } of LANGUAGES) {
      await setLanguage(code);
      const locale = (await import(`../i18n/${code}.ts`)).default as Record<string, string>;
      for (const key of ["tiles.spark", "tiles.ping", "tiles.beacon", "tiles.relay", "tiles.constellation", "wallet.flow.replenish.says"]) {
        expect(locale[key], `${code} ${key}`).toBeTruthy();
      }
      expect(decorateTile(100)?.name, code).toBe(locale["tiles.spark"]);
    }
    await setLanguage("en");
  });
});
