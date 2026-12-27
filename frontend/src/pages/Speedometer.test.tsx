import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { generateSecretKey, getPublicKey, verifyEvent, type VerifiedEvent } from "nostr-tools";
import { nip19 } from "nostr-tools";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { secretKeySigner, type Signer } from "@tollbooth-dpyc/web";
import { registerPerformantRelay } from "../i18n/index.ts";
import type { RelayAccount } from "../lib/relay.ts";
import { PROBE_KIND, type ProgressListener, type RaceProgress, type RelayRun } from "../lib/speedometer.ts";

const patronSk = generateSecretKey();
const patronHex = getPublicKey(patronSk);
const patronNpub = nip19.npubEncode(patronHex);

/** How the patron is signed in on this browser. */
const state = vi.hoisted(() => ({ npub: "", signedIn: true, local: null as Signer | null }));

vi.mock("@tollbooth-dpyc/web", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web")>("@tollbooth-dpyc/web");
  return { ...actual, defaultSigner: () => state.local };
});

vi.mock("@tollbooth-dpyc/web/react", async () => {
  const actual = await vi.importActual<typeof import("@tollbooth-dpyc/web/react")>("@tollbooth-dpyc/web/react");
  return {
    ...actual,
    useSession: () => ({
      npub: state.npub,
      signedIn: state.signedIn,
      canSign: state.local !== null,
      notice: "",
      dismissNotice: () => undefined,
      refresh: () => undefined,
      signOut: () => undefined,
    }),
  };
});

vi.mock("../lib/relay.ts", async () => {
  const actual = await vi.importActual<typeof import("../lib/relay.ts")>("../lib/relay.ts");
  return { ...actual, checkRelayStatus: vi.fn() };
});

/** Lets a test hold every relay mid-race, after its second ping. */
const gate = vi.hoisted(() => ({ hold: null as Promise<void> | null }));

vi.mock("../lib/speedometer.ts", async () => {
  const actual = await vi.importActual<typeof import("../lib/speedometer.ts")>("../lib/speedometer.ts");
  return {
    ...actual,
    raceRelay: vi.fn(
      async (
        url: string,
        events: readonly VerifiedEvent[],
        _deps?: unknown,
        onProgress?: ProgressListener,
      ): Promise<RelayRun> => {
        const run: RelayRun = { url, connectMs: 1, readMs: 1, error: null, pings: [] };
        const total = events.length;
        const report = (stage: RaceProgress["stage"]) =>
          onProgress?.({ url, stage, total, run: { ...run, pings: [...run.pings] } });
        report("connecting");
        report("connected");
        report("subscribed");
        for (const [i] of events.entries()) {
          // PerformantRelay is quicker on the write than the public relays.
          const fast = url.includes("performant");
          run.pings.push({ n: i + 1, writeMs: fast ? 124 : 151, deliverMs: fast ? 180 : 220, ok: true, message: "" });
          report("ping");
          if (gate.hold && i === 1) await gate.hold;
        }
        report("done");
        return run;
      },
    ),
  };
});

import { checkRelayStatus } from "../lib/relay.ts";
import { raceRelay } from "../lib/speedometer.ts";
import Speedometer, { raceSigner } from "./Speedometer.tsx";

await registerPerformantRelay();

const account = (over: Partial<RelayAccount> = {}): RelayAccount => ({
  success: true,
  relay_url: "wss://performant.tollbooth-dpyc.org",
  funded: true,
  status: "active",
  remaining_sats: 400,
  estimated_events_remaining: 40000,
  events_billed: 0,
  child_keys: [],
  msats_per_event: 10,
  ...over,
});

const show = () =>
  render(
    <MemoryRouter initialEntries={["/speedometer"]}>
      <Speedometer />
    </MemoryRouter>,
  );

const runButton = () => screen.getByRole("button", { name: "Run the race" });

beforeEach(() => {
  state.npub = patronNpub;
  state.signedIn = true;
  state.local = null;
  vi.mocked(checkRelayStatus).mockResolvedValue(account());
  vi.mocked(raceRelay).mockClear();
  gate.hold = null;
});

describe("speedometer signer", () => {
  it("lets a patron signed in by DM, with no key in the browser, run the race", async () => {
    // iPad Safari: no NIP-07 extension, no session nsec, signed in through a holder grant.
    expect(state.local).toBeNull();
    show();
    await waitFor(() => expect(checkRelayStatus).toHaveBeenCalled());
    expect(screen.queryByText(/Sign in with a session key or a Nostr extension/)).toBeNull();
    await waitFor(() => expect(runButton()).toBeEnabled());
  });

  it("signs with a throwaway key addressed to the patron when the browser holds no key", async () => {
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await waitFor(() => expect(raceRelay).toHaveBeenCalledTimes(4));
    const [url, events] = vi.mocked(raceRelay).mock.calls[0];
    expect(url).toBe("wss://performant.tollbooth-dpyc.org");
    expect(events).toHaveLength(5);
    for (const e of events) {
      expect(e.kind).toBe(PROBE_KIND);
      expect(verifyEvent(e)).toBe(true);
      expect(e.pubkey).not.toBe(patronHex);
      expect(e.tags).toContainEqual(["p", patronHex]);
    }
    expect(vi.mocked(raceRelay).mock.calls.map((c) => c[0])).toEqual([
      "wss://performant.tollbooth-dpyc.org",
      "wss://relay.damus.io",
      "wss://nos.lol",
      "wss://relay.primal.net",
    ]);
  });

  it("keeps using a key the browser holds, still addressed to the patron", async () => {
    state.local = secretKeySigner(patronSk);
    expect(raceSigner(state.local)).toEqual({ signer: state.local, throwaway: false });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await waitFor(() => expect(raceRelay).toHaveBeenCalled());
    const events = vi.mocked(raceRelay).mock.calls[0][1];
    expect(events.every((e) => e.pubkey === patronHex)).toBe(true);
    expect(events[0].tags).toContainEqual(["p", patronHex]);
  });

  it("makes a fresh throwaway key when there is no local signer", async () => {
    const a = raceSigner(null);
    const b = raceSigner(null);
    expect(a.throwaway).toBe(true);
    expect(await a.signer.getPublicKey()).not.toBe(await b.signer.getPublicKey());
  });

  it("stays disabled, with the funding prompt, when the patron is not funded", async () => {
    vi.mocked(checkRelayStatus).mockResolvedValue(account({ funded: false, status: "not_funded", remaining_sats: 0 }));
    show();
    await screen.findByText(/isn't funded on PerformantRelay/);
    expect(runButton()).toBeDisabled();
    expect(screen.getByRole("link", { name: "Buy a 100-sat trial" })).toBeInTheDocument();
  });
});

describe("speedometer layout", () => {
  it("shows PerformantRelay as the locked subject, apart from the public competition", async () => {
    show();
    const subject = screen.getByTestId("subject");
    expect(within(subject).getAllByText("Testing").length).toBeGreaterThan(0);
    expect(within(subject).getByText("PerformantRelay")).toBeInTheDocument();
    expect(within(subject).getByText("performant.tollbooth-dpyc.org")).toBeInTheDocument();
    expect(within(subject).getByText("Always included")).toBeInTheDocument();
    // The only control in the subject row may be its (i) tip; the relay itself cannot be toggled off.
    expect(within(subject).queryByRole("button", { pressed: true })).toBeNull();
    expect(within(subject).queryByRole("button", { pressed: false })).toBeNull();

    const competition = screen.getByTestId("competition");
    expect(within(competition).getByText("Public competition")).toBeInTheDocument();
    expect(within(competition).queryByText("performant.tollbooth-dpyc.org")).toBeNull();
    for (const host of ["relay.damus.io", "nos.lol", "relay.primal.net"]) {
      expect(within(competition).getByRole("button", { name: host })).toHaveAttribute("aria-pressed", "true");
    }
    expect(within(competition).getByText("Add a relay to compare")).toBeInTheDocument();
  });

  it("counts the relays and pings the race will run, and follows the toggles", async () => {
    show();
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Relays: 4 · Pings: 5");
    fireEvent.click(screen.getByRole("button", { name: "nos.lol" }));
    expect(screen.getByRole("button", { name: "nos.lol" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Relays: 3 · Pings: 5");
    fireEvent.click(screen.getByRole("radio", { name: "20" }));
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Relays: 3 · Pings: 20");

    const input = document.getElementById("custom-relay") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "wss://relay.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(within(screen.getByTestId("competition")).getByRole("button", { name: "relay.example" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Relays: 4 · Pings: 20");
  });
});

describe("speedometer live race", () => {
  it("shows gauges and lap progress while the race is still in flight, then the finish", async () => {
    let release = () => {};
    gate.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());

    // Mid-race: every relay has reported two pings and is paused there.
    const live = await screen.findByTestId("live-race");
    await waitFor(() => expect(live).toHaveAttribute("data-phase", "racing"));
    await waitFor(() =>
      expect(within(screen.getByTestId("lane-performant.tollbooth-dpyc.org")).getByText(/^2\/5/)).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("results")).toBeNull();
    expect(screen.queryByTestId("finish")).toBeNull();

    const subject = screen.getByTestId("gauges-subject");
    const dial = within(subject).getByTestId("gauge-performant.tollbooth-dpyc.org");
    expect(within(subject).getAllByText("Testing").length).toBeGreaterThan(0);
    expect(within(dial).getByTestId("readout")).toHaveTextContent("180 ms");
    expect(within(dial).getByTestId("delivered")).toHaveTextContent("Delivered 100%");
    expect(within(dial).getByTestId("status")).toHaveTextContent("Lap 3 / 5");
    expect(within(dial).getAllByTestId("lap-dot").map((d) => d.getAttribute("data-state"))).toEqual([
      "delivered",
      "delivered",
      "pending",
      "pending",
      "pending",
    ]);
    // Needle swung off the left stop to the latest delivery latency.
    expect(Number(within(dial).getByTestId("needle").getAttribute("data-angle"))).toBeGreaterThan(-90);

    const competition = screen.getByTestId("gauges-competition");
    expect(within(competition).getByText("Public competition")).toBeInTheDocument();
    for (const h of ["relay.damus.io", "nos.lol", "relay.primal.net"]) {
      expect(within(competition).getByTestId(`gauge-${h}`)).toBeInTheDocument();
    }
    expect(within(competition).queryByTestId("gauge-performant.tollbooth-dpyc.org")).toBeNull();

    release();
    const finish = await screen.findByTestId("finish");
    expect(finish).toHaveTextContent("PerformantRelay won Write p50 by 27 ms over");
    expect(finish).toHaveTextContent("every relay delivered 100%");
    expect(screen.getByTestId("live-race")).toHaveAttribute("data-phase", "done");
    expect(within(dial).getByTestId("status")).toHaveTextContent("Finished");
    expect(within(dial).getByTestId("readout")).toHaveTextContent("p50");
    expect(within(dial).getAllByTestId("lap-dot").every((d) => d.getAttribute("data-state") === "delivered")).toBe(true);
    const results = screen.getByTestId("results");
    expect(within(results).getAllByText(/Delivery \(publish → subscriber\)/).length).toBeGreaterThan(0);
    expect(within(results).getByText("Raw pings")).toBeInTheDocument();
  });
});

describe("speedometer single-pane cockpit", () => {
  it("never tells the visitor to open DevTools", async () => {
    show();
    expect(document.body.textContent).not.toMatch(/dev\s*tools/i);
    expect(screen.getByText("Live browser WebSocket benchmark.")).toBeInTheDocument();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await screen.findByTestId("finish");
    expect(document.body.textContent).not.toMatch(/dev\s*tools/i);
  });

  it("draws the race track and all four network stages before the race", () => {
    show();
    const diagram = screen.getByTestId("network-stages");
    for (const stage of ["connect", "write", "delivery", "read"]) {
      const node = within(diagram).getByTestId(`stage-${stage}`);
      expect(node).toHaveAttribute("data-state", "idle");
      expect(within(node).getByTestId(`stage-${stage}-ms`)).toHaveTextContent("—");
    }
    expect(within(diagram).getByTestId("stage-connect")).toHaveTextContent("1 · Connect");
    expect(within(diagram).getByTestId("stage-write")).toHaveTextContent("EVENT → OK");
    expect(within(diagram).getByTestId("stage-delivery")).toHaveTextContent("3 · Delivery");
    expect(within(diagram).getByTestId("stage-read")).toHaveTextContent("REQ → EOSE");
    expect(within(diagram).getByTestId("node-publisher")).toHaveTextContent("Publisher WS");
    expect(within(diagram).getByTestId("node-subscriber")).toHaveTextContent("Subscriber WS");
    expect(within(diagram).getByTestId("node-relay")).toHaveTextContent("Relay");
  });

  it("lights the active stage while racing and shows PerformantRelay's live stage timings", async () => {
    let release = () => {};
    gate.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());

    const diagram = screen.getByTestId("network-stages");
    await waitFor(() => expect(diagram).toHaveAttribute("data-race-stage", "ping"));
    expect(within(diagram).getByTestId("stage-write")).toHaveAttribute("data-state", "active");
    expect(within(diagram).getByTestId("stage-delivery")).toHaveAttribute("data-state", "active");
    expect(within(diagram).getByTestId("stage-connect")).toHaveAttribute("data-state", "done");
    expect(within(diagram).getByTestId("stage-read")).toHaveAttribute("data-state", "done");
    // Mid-race: connect, read and the write p50 so far are already on the diagram.
    expect(within(diagram).getByTestId("stage-connect-ms")).toHaveTextContent("1.0 ms");
    expect(within(diagram).getByTestId("stage-read-ms")).toHaveTextContent("1.0 ms");
    expect(within(diagram).getByTestId("stage-write-ms")).toHaveTextContent("124 ms");
    expect(within(diagram).getByTestId("stage-delivery-ms")).toHaveTextContent("180 ms");
    // The hero dial sits beside the diagram, with the public competition on the other side.
    const hero = screen.getByTestId("gauges-subject");
    expect(within(hero).getByTestId("gauge-performant.tollbooth-dpyc.org")).toBeInTheDocument();
    expect(within(screen.getByTestId("gauges-competition")).getAllByTestId(/^gauge-/)).toHaveLength(3);
    // Live metrics fill the lower grid while the race is still underway.
    expect(screen.getByTestId("metrics-live")).toBeInTheDocument();

    release();
    await screen.findByTestId("finish");
    expect(diagram).toHaveAttribute("data-race-stage", "done");
    for (const stage of ["connect", "write", "delivery", "read"]) {
      expect(within(diagram).getByTestId(`stage-${stage}`)).toHaveAttribute("data-state", "done");
    }
    expect(within(diagram).getByTestId("stage-write-ms")).toHaveTextContent("124 ms");
    expect(screen.getByTestId("results")).toBeInTheDocument();
    expect(screen.queryByTestId("metrics-live")).toBeNull();
  });

  it("uses the wide cockpit container rather than the narrow page column", () => {
    const { container } = show();
    expect(container.querySelector(".page-cockpit")).not.toBeNull();
    expect(screen.getByTestId("cockpit-bar")).toContainElement(runButton());
    expect(screen.getByTestId("cockpit-bar")).toContainElement(screen.getByTestId("race-plan"));
  });
});
