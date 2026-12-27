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
      "wss://relay.snort.social",
      "wss://offchain.pub",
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
    for (const host of ["relay.snort.social", "offchain.pub", "relay.primal.net"]) {
      expect(within(competition).getByRole("button", { name: host })).toHaveAttribute("aria-pressed", "true");
    }
    expect(within(competition).getByText("Add a relay to compare")).toBeInTheDocument();
  });

  it("counts the relays and pings the race will run, and follows the toggles", async () => {
    show();
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Relays: 4 · Pings: 5");
    fireEvent.click(screen.getByRole("button", { name: "offchain.pub" }));
    expect(screen.getByRole("button", { name: "offchain.pub" })).toHaveAttribute("aria-pressed", "false");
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
    for (const h of ["relay.snort.social", "offchain.pub", "relay.primal.net"]) {
      expect(within(competition).getByTestId(`gauge-${h}`)).toBeInTheDocument();
    }
    expect(within(competition).queryByTestId("gauge-performant.tollbooth-dpyc.org")).toBeNull();

    release();
    const finish = await screen.findByTestId("finish");
    expect(finish).toHaveTextContent("PerformantRelay won round-trip p50 by 40 ms over");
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
      // Before a race the cockpit is a ghosted sample of a finished race.
      expect(node).toHaveAttribute("data-state", "done");
      expect(within(node).getByTestId(`stage-${stage}-ms`)).not.toHaveTextContent("—");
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

/** Per-relay timings for one mocked race: [connect, read, write, deliver | null]. */
type Timing = { connect: number; read: number; write: number; deliver: number | null };

function mockTimings(byHost: Record<string, Timing>) {
  vi.mocked(raceRelay).mockImplementation(async (url, events, _deps, onProgress) => {
    const host = url.replace(/^wss?:\/\//, "");
    const tm = byHost[host];
    const run: RelayRun = { url, connectMs: tm.connect, readMs: tm.read, error: null, pings: [] };
    const report = (stage: RaceProgress["stage"]) =>
      onProgress?.({ url, stage, total: events.length, run: { ...run, pings: [...run.pings] } });
    report("connecting");
    report("connected");
    report("subscribed");
    for (const [i] of events.entries()) {
      run.pings.push({ n: i + 1, writeMs: tm.write, deliverMs: tm.deliver, ok: tm.deliver !== null, message: "" });
      report("ping");
    }
    report("done");
    return run;
  });
}

// PerformantRelay writes fastest (94 ms) but relay.primal.net has the fastest round trip... 
// here the opposite of the screenshot: snort writes slower than PerformantRelay yet delivers sooner.
const ROUND_TRIP_CASE: Record<string, Timing> = {
  "performant.tollbooth-dpyc.org": { connect: 358, read: 106, write: 94, deliver: 140 },
  "relay.snort.social": { connect: 977, read: 158, write: 157, deliver: 120 },
  "offchain.pub": { connect: 700, read: 90, write: 80, deliver: null },
  "relay.primal.net": { connect: 822, read: 115, write: 115, deliver: 200 },
};

const stages = () => {
  const d = screen.getByTestId("network-stages");
  return {
    relay: within(d).getByTestId("node-relay").textContent,
    note: within(d).getByTestId("stages-note").textContent,
    connect: within(d).getByTestId("stage-connect-ms").textContent,
    write: within(d).getByTestId("stage-write-ms").textContent,
    delivery: within(d).getByTestId("stage-delivery-ms").textContent,
    read: within(d).getByTestId("stage-read-ms").textContent,
  };
};

async function runRoundTripRace() {
  mockTimings(ROUND_TRIP_CASE);
  show();
  await waitFor(() => expect(runButton()).toBeEnabled());
  fireEvent.click(runButton());
  await screen.findByTestId("finish");
}

describe("speedometer round-trip scoring and relay selection", () => {
  it("scores the lanes, the Fastest badge and the winner by full round-trip delivery, not by write", async () => {
    await runRoundTripRace();
    // offchain.pub writes fastest (80 ms) but delivered nothing: its lane shows an em dash and it cannot win.
    expect(screen.getByTestId("lane-offchain.pub")).toHaveTextContent("0/5 · —");
    // Lanes show the round trip (delivery p50), not the write.
    expect(screen.getByTestId("lane-relay.snort.social")).toHaveTextContent("5/5 · 120 ms");
    expect(screen.getByTestId("lane-performant.tollbooth-dpyc.org")).toHaveTextContent("5/5 · 140 ms");
    expect(screen.getByTestId("lane-relay.primal.net")).toHaveTextContent("5/5 · 200 ms");

    const finish = screen.getByTestId("finish");
    expect(finish).toHaveTextContent("relay.snort.social won round-trip p50 by 20 ms over PerformantRelay");
    expect(finish).not.toHaveTextContent("Write p50");

    const snort = screen.getByTestId("gauge-relay.snort.social");
    expect(within(snort).getByText("Fastest")).toBeInTheDocument();
    expect(within(screen.getByTestId("gauge-performant.tollbooth-dpyc.org")).queryByText("Fastest")).toBeNull();
    expect(within(screen.getByTestId("gauge-offchain.pub")).queryByText("Fastest")).toBeNull();
    // A finished dial with no deliveries reads an em dash rather than falling back to its write.
    expect(within(screen.getByTestId("gauge-offchain.pub")).getByTestId("readout")).toHaveTextContent("—");
  });

  it("defaults the Network Stages diagram to the round-trip winner after the race", async () => {
    await runRoundTripRace();
    expect(stages()).toEqual({
      relay: "Relayrelay.snort.social",
      note: "Showing timings for relay.snort.social · click any relay to compare",
      connect: "977 ms",
      write: "157 ms",
      delivery: "120 ms",
      read: "158 ms",
    });
    expect(screen.getByTestId("gauge-relay.snort.social")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("lane-relay.snort.social")).toHaveAttribute("aria-pressed", "true");
  });

  it("shows PerformantRelay on the diagram before a race", () => {
    show();
    expect(screen.getByTestId("network-stages")).toHaveAttribute("data-relay", "PerformantRelay");
    expect(within(screen.getByTestId("node-relay")).getByText("PerformantRelay")).toBeInTheDocument();
  });

  it("switches the diagram and highlights the metrics row when another relay's dial is clicked", async () => {
    await runRoundTripRace();
    fireEvent.click(screen.getByTestId("gauge-relay.primal.net"));
    expect(stages()).toEqual({
      relay: "Relayrelay.primal.net",
      note: "Showing timings for relay.primal.net · click any relay to compare",
      connect: "822 ms",
      write: "115 ms",
      delivery: "200 ms",
      read: "115 ms",
    });
    expect(screen.getByTestId("gauge-relay.primal.net")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("lane-relay.primal.net")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("gauge-relay.snort.social")).toHaveAttribute("aria-pressed", "false");

    const metrics = screen.getByTestId("metrics");
    const highlighted = [...metrics.querySelectorAll('[data-selected="true"]')];
    expect(highlighted).toHaveLength(4);
    for (const row of highlighted) expect(row).toHaveTextContent("relay.primal.net");
  });

  it("switches the diagram when a Race Track lane is clicked, including PerformantRelay's", async () => {
    await runRoundTripRace();
    fireEvent.click(screen.getByTestId("lane-performant.tollbooth-dpyc.org"));
    expect(stages()).toMatchObject({
      relay: "RelayPerformantRelay",
      connect: "358 ms",
      write: "94 ms",
      delivery: "140 ms",
      read: "106 ms",
    });
    expect(screen.getByTestId("gauge-performant.tollbooth-dpyc.org")).toHaveAttribute("aria-pressed", "true");

    // A relay that delivered nothing still shows its own connect, write and read, with delivery as an em dash.
    fireEvent.click(screen.getByTestId("lane-offchain.pub"));
    expect(stages()).toMatchObject({ relay: "Relayoffchain.pub", connect: "700 ms", write: "80 ms", delivery: "—", read: "90 ms" });
  });

  it("forgets a manual pick when a new race starts, so the next finish shows the new winner", async () => {
    await runRoundTripRace();
    fireEvent.click(screen.getByTestId("gauge-relay.primal.net"));
    expect(screen.getByTestId("network-stages")).toHaveAttribute("data-relay", "relay.primal.net");
    fireEvent.click(runButton());
    await waitFor(() => expect(raceRelay).toHaveBeenCalledTimes(8));
    await waitFor(() => expect(screen.getByTestId("live-race")).toHaveAttribute("data-phase", "done"));
    await waitFor(() => expect(screen.getByTestId("network-stages")).toHaveAttribute("data-relay", "relay.snort.social"));
  });
});

describe("speedometer sample preview", () => {
  it("ghosts a labeled sample of the finished cockpit before a race", async () => {
    show();
    const banner = screen.getByTestId("sample-preview-banner");
    expect(banner).toHaveTextContent("Sample preview");
    expect(banner).toHaveTextContent("These are example timings, not a measurement.");
    expect(within(banner).getByRole("button", { name: "Run a live race" })).toBeInTheDocument();
    const ghost = screen.getByTestId("sample-preview");
    expect(ghost).toHaveClass("sample-ghost");
    expect(ghost).toHaveAttribute("aria-hidden", "true");
    expect(within(ghost).getByTestId("gauge-performant.tollbooth-dpyc.org")).toBeInTheDocument();
    expect(within(ghost).getByTestId("race-track")).toBeInTheDocument();
    expect(within(ghost).getByTestId("finish")).toBeInTheDocument();
    expect(within(ghost).getByTestId("metrics-sample")).toBeInTheDocument();
    expect(within(ghost).getByTestId("lane-performant.tollbooth-dpyc.org")).toHaveTextContent("5/5 · 162 ms");
    // Lanes in the preview are not buttons, so nothing can be picked before a live race.
    expect(within(ghost).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByTestId("live-race")).toBeNull();
    expect(raceRelay).not.toHaveBeenCalled();
  });

  it("offers visitors Sign in and a starter tranche instead of a run button", async () => {
    vi.mocked(checkRelayStatus).mockClear();
    state.signedIn = false;
    state.npub = "";
    show();
    const banner = screen.getByTestId("sample-preview-banner");
    expect(within(banner).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(within(banner).getByRole("link", { name: "Buy a 100-sat starter tranche" })).toHaveAttribute("href", "/usage?sats=100");
    expect(screen.getByTestId("sample-preview")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(checkRelayStatus).not.toHaveBeenCalled();
  });

  it("drops the sample the moment a live race starts, and never shows it again after the finish", async () => {
    let release!: () => void;
    gate.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Earlier cases swap in their own timings; use a race that pauses mid-flight.
    vi.mocked(raceRelay).mockImplementation(async (url, events, _deps, onProgress) => {
      const fast = url.includes("performant");
      const run: RelayRun = { url, connectMs: 1, readMs: 1, error: null, pings: [] };
      const report = (stage: RaceProgress["stage"]) =>
        onProgress?.({ url, stage, total: events.length, run: { ...run, pings: [...run.pings] } });
      report("subscribed");
      for (const [i] of events.entries()) {
        run.pings.push({ n: i + 1, writeMs: fast ? 124 : 151, deliverMs: fast ? 180 : 220, ok: true, message: "" });
        report("ping");
        if (gate.hold && i === 1) await gate.hold;
      }
      report("done");
      return run;
    });
    show();
    expect(screen.getByTestId("sample-preview")).toBeInTheDocument();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByTestId("live-race")).toHaveAttribute("data-phase", "racing"));
    expect(screen.queryByTestId("sample-preview")).toBeNull();
    expect(screen.queryByTestId("sample-preview-banner")).toBeNull();
    expect(screen.queryByTestId("metrics-sample")).toBeNull();
    // The sample's 162 ms never appears while the live race is in flight.
    expect(screen.getByTestId("lane-performant.tollbooth-dpyc.org")).not.toHaveTextContent("162 ms");
    expect(document.body.textContent).not.toContain("162 ms");
    release();
    await screen.findByTestId("finish");
    expect(screen.queryByTestId("sample-preview")).toBeNull();
    expect(screen.queryByText("Sample preview")).toBeNull();
    expect(screen.getByTestId("live-race")).toHaveAttribute("data-phase", "done");
    expect(screen.getByTestId("lane-performant.tollbooth-dpyc.org")).toHaveTextContent("5/5 · 180 ms");
  });
});

/** A race where each relay has its own per-ping deliveries (null = missed). */
function mockPerPing(byHost: Record<string, readonly (number | null)[]>) {
  vi.mocked(raceRelay).mockImplementation(async (url, events, _deps, onProgress) => {
    const host = url.replace(/^wss?:\/\//, "");
    const ds = byHost[host];
    const run: RelayRun = { url, connectMs: 50, readMs: 20, error: null, pings: [] };
    const report = (stage: RaceProgress["stage"]) =>
      onProgress?.({ url, stage, total: events.length, run: { ...run, pings: [...run.pings] } });
    report("subscribed");
    for (const [i] of events.entries()) {
      const d = ds[i % ds.length];
      run.pings.push({ n: i + 1, writeMs: 80, deliverMs: d, ok: d !== null, message: "" });
      report("ping");
    }
    report("done");
    return run;
  });
}

const segmentsOf = (host: string) => [...screen.getByTestId(`segments-${host}`).querySelectorAll(".race-seg")];
const laneWidth = (host: string) => Number(screen.getByTestId(`segments-${host}`).getAttribute("data-width"));

async function pickPings(n: number) {
  fireEvent.click(screen.getByRole("radio", { name: String(n) }));
}

describe("segmented race track", () => {
  for (const n of [5, 10, 20]) {
    it(`draws ${n} segments per lane for ${n} attempted pings`, async () => {
      mockPerPing({
        "performant.tollbooth-dpyc.org": [60, 62, 58, 61, 59],
        "relay.snort.social": [100, 104, 98, 101, 99],
        "offchain.pub": [120, 118, 121, 119, 122],
        "relay.primal.net": [110, 112, 108, 111, 109],
      });
      show();
      await waitFor(() => expect(runButton()).toBeEnabled());
      await pickPings(n);
      fireEvent.click(runButton());
      await screen.findByTestId("finish");
      for (const h of ["performant.tollbooth-dpyc.org", "relay.snort.social", "offchain.pub", "relay.primal.net"]) {
        expect(segmentsOf(h)).toHaveLength(n);
      }
    });
  }

  it("draws the faster 5/5 relay's lane strictly shorter than the slower one's", async () => {
    mockPerPing({
      "performant.tollbooth-dpyc.org": [58, 62, 60, 67, 63],
      "relay.snort.social": [110, 118, 121, 115, 126],
      "offchain.pub": [120, 118, 121, 119, 122],
      "relay.primal.net": [110, 112, 108, 111, 109],
    });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await screen.findByTestId("finish");
    expect(laneWidth("performant.tollbooth-dpyc.org")).toBeLessThan(laneWidth("relay.snort.social"));
    expect(laneWidth("offchain.pub")).toBeCloseTo(100);
    expect(screen.getByTestId("race-legend")).toHaveTextContent("Shorter = faster · 1 segment per ping");
    expect(screen.getByTestId("finish")).toHaveTextContent("PerformantRelay won");
  });

  it("draws missed pings as penalty segments and disqualifies that relay even if its delivered pings were faster", async () => {
    mockPerPing({
      "performant.tollbooth-dpyc.org": [90, 95, 92, 91, 93],
      "relay.snort.social": [20, 20, null, 20, 20],
      "offchain.pub": [120, 118, 121, 119, 122],
      "relay.primal.net": [110, 112, 108, 111, 109],
    });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await screen.findByTestId("finish");
    const snort = segmentsOf("relay.snort.social");
    expect(snort.filter((s) => s.getAttribute("data-state") === "missed")).toHaveLength(1);
    expect(snort[2].getAttribute("data-ms")).toBe("350.0");
    expect(snort[2].className).toContain("race-seg-missed");
    expect(screen.getByTestId("readout-relay.snort.social")).toHaveTextContent("4/5 · missed");
    expect(screen.getByTestId("lane-relay.snort.social").querySelector('[aria-label="Leader"]')).toBeNull();
    expect(within(screen.getByTestId("gauge-relay.snort.social")).queryByText("Fastest")).toBeNull();
    expect(screen.getByTestId("lane-performant.tollbooth-dpyc.org").querySelector('[aria-label="Leader"]')).not.toBeNull();
    expect(screen.getByTestId("finish")).toHaveTextContent("PerformantRelay won");
    expect(screen.getByTestId("finish")).not.toHaveTextContent("relay.snort.social won");
  });

  it("shows an honest no-winner banner when no relay delivered 100%", async () => {
    mockPerPing({
      "performant.tollbooth-dpyc.org": [90, null, 92, 91, 93],
      "relay.snort.social": [null, null, null, null, null],
      "offchain.pub": [120, 118, null, 119, 122],
      "relay.primal.net": [110, 112, 108, null, 109],
    });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await screen.findByTestId("finish");
    expect(screen.getByTestId("finish")).toHaveTextContent("No relay delivered 100% — no winner");
    expect(screen.getByTestId("race-track").querySelector('[aria-label="Leader"]')).toBeNull();
    for (const g of ["performant.tollbooth-dpyc.org", "relay.snort.social", "offchain.pub", "relay.primal.net"]) {
      expect(within(screen.getByTestId(`gauge-${g}`)).queryByText("Fastest")).toBeNull();
    }
    expect(screen.getByTestId("readout-relay.snort.social")).toHaveTextContent("0/5 · —");
  });

  it("renders proportional segmented bars in the ghosted sample preview", () => {
    show();
    const ghost = screen.getByTestId("sample-preview");
    expect(ghost).toHaveClass("sample-ghost");
    const pr = within(ghost).getByTestId("segments-performant.tollbooth-dpyc.org");
    expect(pr.querySelectorAll(".race-seg")).toHaveLength(5);
    const w = (h: string) => Number(within(ghost).getByTestId(`segments-${h}`).getAttribute("data-width"));
    expect(w("performant.tollbooth-dpyc.org")).toBeLessThan(w("relay.primal.net"));
    expect(w("relay.primal.net")).toBeLessThan(w("relay.snort.social"));
    expect(w("relay.snort.social")).toBeLessThan(w("offchain.pub"));
    expect(w("offchain.pub")).toBeCloseTo(100);
  });
});
