import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { generateSecretKey, getPublicKey, verifyEvent, type VerifiedEvent } from "nostr-tools";
import { nip19 } from "nostr-tools";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { secretKeySigner, type Signer } from "@tollbooth-dpyc/web";
import { registerPerformantRelay } from "../i18n/index.ts";
import type { BoardEntry, RelayAccount, RelayDirectory } from "../lib/relay.ts";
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
  return {
    ...actual,
    checkRelayStatus: vi.fn(),
    discoverPublicRelays: vi.fn(),
    getRaceLeaderboard: vi.fn(),
    runOfficialRace: vi.fn(),
  };
});


/** Per-relay behaviour of the mocked warm race; tests swap it with mockRelay. */
const relayMock = vi.hoisted(() => ({ one: null as null | ((url: string, events: readonly VerifiedEvent[], onProgress?: ProgressListener) => Promise<RelayRun>) }));

async function mockOne(url: string, events: readonly VerifiedEvent[], onProgress?: ProgressListener): Promise<RelayRun> {
  if (relayMock.one) return relayMock.one(url, events, onProgress);
  const run: RelayRun = { url, connectMs: 1, readMs: 1, error: null, pings: [], warmup: null };
  const total = events.length;
  const report = (stage: RaceProgress["stage"]) =>
    onProgress?.({ url, stage, total, run: { ...run, pings: [...run.pings] } });
  report("connecting");
  report("connected");
  report("subscribed");
  report("ready");
  run.warmup = { n: 0, writeMs: 1, deliverMs: 1, ok: true, message: "" };
  report("warmup");
  for (const [i] of events.entries()) {
    // PerformantRelay is quicker on the write than the public relays.
    const fast = url.includes("performant");
    run.pings.push({ n: i + 1, writeMs: fast ? 124 : 151, deliverMs: fast ? 180 : 220, ok: true, message: "" });
    report("ping");
    if (gate.hold && i === 1) await gate.hold;
  }
  report("done");
  return run;
}

/** Makes each relay of the mocked race behave as `impl` (the old per-relay raceRelay shape). */
function mockRelay(impl: (url: string, events: readonly VerifiedEvent[], deps: unknown, onProgress?: ProgressListener) => Promise<RelayRun>) {
  relayMock.one = (url, events, onProgress) => impl(url, events, undefined, onProgress);
}

/** Lets a test hold every relay mid-race, after its second ping. */
const gate = vi.hoisted(() => ({ hold: null as Promise<void> | null }));

vi.mock("../lib/speedometer.ts", async () => {
  const actual = await vi.importActual<typeof import("../lib/speedometer.ts")>("../lib/speedometer.ts");
  return {
    ...actual,
    raceAll: vi.fn(
      async (
        urls: readonly string[],
        events: readonly VerifiedEvent[],
        _warmup: VerifiedEvent,
        _deps?: unknown,
        onProgress?: ProgressListener,
      ): Promise<RelayRun[]> => Promise.all(urls.map((url) => mockOne(url, events, onProgress))),
    ),
  };
});

import { checkRelayStatus, discoverPublicRelays, getRaceLeaderboard, runOfficialRace, type OfficialRace } from "../lib/relay.ts";
import { raceAll } from "../lib/speedometer.ts";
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

const directory = (): RelayDirectory => ({
  success: true,
  source: "nip66",
  monitors_answered: 3,
  discovered: 829,
  fetched_at: 1_800_000_000,
  relays: [
    { url: "wss://relay.snort.social", name: "memlay", monitors: 2, rtt_open_ms: 1189, verified: true },
    { url: "wss://offchain.pub", name: "offchain.pub", monitors: 1, rtt_open_ms: 2602, verified: true },
    { url: "wss://relay.primal.net", name: "Primal Public Relay", monitors: 1, rtt_open_ms: 1013, verified: true },
    { url: "wss://towarzystwo.czas.live", name: "strfry default", monitors: 8, rtt_open_ms: 488, verified: false },
    { url: "wss://relay.murphy-solutions.com", name: "Murphy Solutions relay", monitors: 8, rtt_open_ms: 536, verified: false },
  ],
});

const VANTAGE = "AWS us-east-1 (Virginia)";

const entry = (rank: number, relay_url: string, p50_ms: number): BoardEntry => ({
  rank,
  relay_url,
  p50_ms,
  pings: rank === 2 ? 10 : 5,
  submitter_pubkey: patronHex,
  submitter_npub: patronNpub,
  // Dec 27, 2026, midday UTC.
  recorded_at: 1_798_372_800,
  vantage: VANTAGE,
});

const RIVALS = ["wss://relay.snort.social", "wss://offchain.pub", "wss://relay.primal.net"];

/** What the MCP answers for an official race: PerformantRelay first, each lane with its own round trips. */
const officialRace = (over: Partial<OfficialRace["leaderboard"]> = {}): OfficialRace => {
  const lane = (url: string, ms: number) => ({
    url,
    not_started: false,
    error: null,
    connect_ms: 40,
    read_ms: 20,
    warmup: { n: 0, write_ms: 3, deliver_ms: 4, ok: true, message: "" },
    pings: [1, 2, 3, 4, 5].map((n) => ({ n, write_ms: ms - 1, deliver_ms: ms, ok: true, message: "" })),
  });
  return {
    success: true,
    race_id: "race-1",
    vantage: VANTAGE,
    started_at: "2026-12-27T17:00:00Z",
    pings: 5,
    leader: "wss://performant.tollbooth-dpyc.org",
    relays: [lane("wss://performant.tollbooth-dpyc.org", 2), ...RIVALS.map((url, i) => lane(url, 3 + i))],
    leaderboard: {
      size: 5,
      window_days: 30,
      recorded: true,
      reason: null,
      ranked: { "wss://performant.tollbooth-dpyc.org": 1, "wss://relay.snort.social": null },
      board: [entry(1, "wss://performant.tollbooth-dpyc.org", 2)],
      ...over,
    },
  };
};

const show = () =>
  render(
    <MemoryRouter initialEntries={["/speedometer"]}>
      <Speedometer />
    </MemoryRouter>,
  );

const runButton = () => screen.getByRole("button", { name: "Race from this browser" });
/** The race controls' official button; the sample banner offers the same race until one runs. */
const officialButton = () =>
  screen.getAllByRole("button", { name: "Run official race" }).find((b) => !b.closest('[data-testid="sample-preview-banner"]'))!;

beforeEach(() => {
  state.npub = patronNpub;
  state.signedIn = true;
  state.local = null;
  vi.mocked(checkRelayStatus).mockResolvedValue(account());
  vi.mocked(raceAll).mockClear();
  relayMock.one = null;
  vi.mocked(discoverPublicRelays).mockResolvedValue(directory());
  vi.mocked(getRaceLeaderboard).mockClear().mockResolvedValue({ success: true, size: 5, window_days: 30, vantage: VANTAGE, board: [] });
  vi.mocked(runOfficialRace).mockReset();
  localStorage.clear();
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
    await waitFor(() => expect(raceAll).toHaveBeenCalledTimes(1));
    const [urls, events] = vi.mocked(raceAll).mock.calls[0];
    const url = urls[0];
    expect(url).toBe("wss://performant.tollbooth-dpyc.org");
    expect(events).toHaveLength(5);
    for (const e of events) {
      expect(e.kind).toBe(PROBE_KIND);
      expect(verifyEvent(e)).toBe(true);
      expect(e.pubkey).not.toBe(patronHex);
      expect(e.tags).toContainEqual(["p", patronHex]);
    }
    expect(vi.mocked(raceAll).mock.calls[0][0]).toEqual([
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
    await waitFor(() => expect(raceAll).toHaveBeenCalled());
    const events = vi.mocked(raceAll).mock.calls[0][1];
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
  it("shows PerformantRelay as the locked subject, apart from the three picked competitors", async () => {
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
    expect(within(competition).getAllByTestId("pick").map((p) => p.textContent)).toEqual([
      "relay.snort.social",
      "offchain.pub",
      "relay.primal.net",
    ]);
    expect(within(competition).getByRole("button", { name: "Choose relays" })).toBeInTheDocument();
  });

  it("runs only with exactly 3 competitors, picked from the discovered relays", async () => {
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Relays: 4 · Pings: 5");
    fireEvent.click(screen.getByRole("button", { name: "Remove offchain.pub" }));
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Pick 3 competitors to race");
    expect(runButton()).toBeDisabled();
    expect(screen.getAllByTestId("pick-empty")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Choose relays" }));
    const panel = await screen.findByTestId("picker-panel");
    expect(within(panel).getByTestId("picker-source")).toHaveTextContent("3 NIP-66 relay monitors · 829 race-ready relays");
    fireEvent.change(within(panel).getByRole("searchbox", { name: "Search relays" }), { target: { value: "murphy" } });
    expect(within(panel).getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(within(panel).getByRole("checkbox", { name: /relay\.murphy-solutions\.com/ }));
    expect(within(panel).getByText("3 of 3 chosen")).toBeInTheDocument();

    // A fourth listed relay cannot be ticked while 3 are chosen.
    fireEvent.change(within(panel).getByRole("searchbox", { name: "Search relays" }), { target: { value: "" } });
    expect(within(panel).getByRole("checkbox", { name: /towarzystwo/ })).toBeDisabled();
    fireEvent.click(within(panel).getByRole("button", { name: "Done" }));

    expect(screen.queryByTestId("picker-panel")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "20" }));
    expect(screen.getByTestId("race-plan")).toHaveTextContent("Relays: 4 · Pings: 20");
    expect(runButton()).toBeEnabled();
    fireEvent.click(runButton());
    await waitFor(() => expect(raceAll).toHaveBeenCalledTimes(1));
    expect(vi.mocked(raceAll).mock.calls[0][0]).toEqual([
      "wss://performant.tollbooth-dpyc.org",
      "wss://relay.snort.social",
      "wss://relay.primal.net",
      "wss://relay.murphy-solutions.com",
    ]);
  });

  it("takes at most one of the viewer's own relays, validated, and keeps the picks across a refresh", async () => {
    const first = show();
    fireEvent.click(screen.getByRole("button", { name: "Choose relays" }));
    const panel = await screen.findByTestId("picker-panel");
    const own = within(panel).getByRole("textbox", { name: /Your own relay/ });
    const use = within(panel).getByRole("button", { name: "Use" });

    fireEvent.change(own, { target: { value: "https://relay.example" } });
    fireEvent.click(use);
    expect(within(panel).getByRole("alert")).toHaveTextContent("Enter a wss:// relay URL");
    fireEvent.change(own, { target: { value: "wss://performant.tollbooth-dpyc.org/" } });
    fireEvent.click(use);
    expect(within(panel).getByRole("alert")).toHaveTextContent("PerformantRelay always races");
    fireEvent.change(own, { target: { value: "wss://mine.example" } });
    fireEvent.click(use);
    expect(within(panel).getByRole("alert")).toHaveTextContent("3 is the limit");

    fireEvent.click(screen.getByRole("button", { name: "Remove relay.primal.net" }));
    fireEvent.click(use);
    expect(within(panel).queryByRole("alert")).toBeNull();
    // A second entry of the viewer's own replaces the first.
    fireEvent.change(own, { target: { value: "wss://Other.Example/" } });
    fireEvent.click(use);
    const picks = within(screen.getByTestId("competition")).getAllByTestId("pick");
    expect(picks.map((p) => [p.textContent, p.dataset.custom])).toEqual([
      ["relay.snort.social", "false"],
      ["offchain.pub", "false"],
      ["other.example", "true"],
    ]);

    first.unmount();
    show();
    expect(within(screen.getByTestId("competition")).getAllByTestId("pick").map((p) => p.textContent)).toEqual([
      "relay.snort.social",
      "offchain.pub",
      "other.example",
    ]);
  });

  it("falls back to the verified relays when discovery is unavailable", async () => {
    vi.mocked(discoverPublicRelays).mockRejectedValue(new Error("offline"));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Choose relays" }));
    const panel = await screen.findByTestId("picker-panel");
    await waitFor(() => expect(within(panel).getByTestId("picker-source")).toHaveTextContent("only the verified relays are listed"));
    expect(within(panel).getAllByRole("checkbox").map((c) => c.getAttribute("title"))).toEqual([
      "wss://relay.snort.social",
      "wss://offchain.pub",
      "wss://relay.primal.net",
    ]);
  });
});

describe("speedometer leaderboard", () => {
  it("shows the top 5 with medals, p50, pings, a dated year and the submitter, even signed out", async () => {
    state.signedIn = false;
    state.npub = "";
    vi.mocked(getRaceLeaderboard).mockResolvedValue({
      success: true,
      size: 5,
      window_days: 30,
      board: [
        entry(1, "wss://performant.tollbooth-dpyc.org", 61.5),
        entry(2, "wss://relay.snort.social", 103),
        entry(3, "wss://offchain.pub", 140),
        entry(4, "wss://relay.primal.net", 162),
        entry(5, "wss://mine.example", 7.25),
      ],
    });
    show();
    const rows = await screen.findAllByTestId("board-row");
    expect(rows).toHaveLength(5);
    expect(within(rows[0]).getByLabelText("Rank 1").className).toContain("medal-gold");
    expect(within(rows[1]).getByLabelText("Rank 2").className).toContain("medal-silver");
    expect(within(rows[2]).getByLabelText("Rank 3").className).toContain("medal-bronze");
    expect(within(rows[3]).getByLabelText("Rank 4").className).toContain("medal-plain");
    expect(rows[0]).toHaveTextContent("PerformantRelay");
    expect(rows[0]).toHaveTextContent("62 ms");
    expect(rows[4]).toHaveTextContent("7.3 ms");
    expect(rows[1]).toHaveTextContent("10 pings");
    expect(rows[0]).toHaveTextContent(/2026/);
    expect(rows[0]).toHaveTextContent(`${patronNpub.slice(0, 8)}…`);
    expect(screen.queryByTestId("board-empty")).toBeNull();
  });

  it("says so when the last 30 days have no results yet", async () => {
    show();
    expect(await screen.findByText("No official races in the last 30 days yet — run one")).toBeInTheDocument();
    expect(screen.getByTestId("board-vantage")).toHaveTextContent("Official races · AWS us-east-1 (Virginia)");
  });

  it("asks the MCP for the official race from the browser, replays it on the track, then reloads the board", async () => {
    vi.mocked(runOfficialRace).mockResolvedValue(officialRace());
    show();
    await waitFor(() => expect(officialButton()).toBeEnabled());
    fireEvent.click(officialButton());
    await waitFor(() => expect(runOfficialRace).toHaveBeenCalledTimes(1));
    expect(vi.mocked(runOfficialRace).mock.calls[0]).toEqual([RIVALS, 5]);
    expect(await screen.findByTestId("finish")).toBeInTheDocument();
    // The browser races nothing itself.
    expect(raceAll).not.toHaveBeenCalled();
    const source = screen.getByTestId("race-source");
    expect(source).toHaveAttribute("data-source", "official");
    expect(source).toHaveTextContent("Official race · AWS us-east-1 (Virginia)");
    expect(source).toHaveTextContent(/2026/);
    expect(segmentsOf("performant.tollbooth-dpyc.org").map((s) => s.getAttribute("data-state"))).toEqual([
      "warmup",
      "delivered",
      "delivered",
      "delivered",
      "delivered",
      "delivered",
    ]);
    expect(screen.getByTestId("readout-relay.primal.net")).toHaveTextContent("5/5 · 5.0 ms");
    expect(await screen.findByTestId("board-status")).toHaveTextContent("Recorded · PerformantRelay is #1");
    await waitFor(() => expect(getRaceLeaderboard).toHaveBeenCalledTimes(2));
  });

  it("races from this browser as your view, and records nothing", async () => {
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    expect(await screen.findByTestId("finish")).toBeInTheDocument();
    expect(screen.getByTestId("race-source")).toHaveTextContent("Your view · this browser · not recorded");
    expect(runOfficialRace).not.toHaveBeenCalled();
    expect(screen.queryByTestId("board-status")).toBeNull();
    expect(getRaceLeaderboard).toHaveBeenCalledTimes(1);
  });

  it("keeps the official race when the leaderboard refuses to record it", async () => {
    vi.mocked(runOfficialRace).mockResolvedValue(
      officialRace({ recorded: false, reason: "rate limited: at most 12 official races recorded per hour per npub", ranked: {}, board: null }),
    );
    show();
    await waitFor(() => expect(officialButton()).toBeEnabled());
    fireEvent.click(officialButton());
    expect(await screen.findByTestId("board-status")).toHaveTextContent("Not recorded: rate limited");
    expect(screen.getByTestId("finish")).toBeInTheDocument();
  });

  it("shows the MCP's refusal and leaves the track ready for another race", async () => {
    vi.mocked(runOfficialRace).mockRejectedValue(new Error("run_race: Official races are limited to 6 per hour per npub"));
    show();
    await waitFor(() => expect(officialButton()).toBeEnabled());
    fireEvent.click(officialButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("limited to 6 per hour");
    expect(screen.queryByTestId("race-source")).toBeNull();
    expect(officialButton()).toBeEnabled();
  });

  it("lets an unfunded patron run the official race, which the MCP signs and pays for", async () => {
    vi.mocked(checkRelayStatus).mockResolvedValue(account({ funded: false, status: "not_funded", remaining_sats: 0 }));
    show();
    await screen.findByText(/isn't funded on PerformantRelay/);
    expect(runButton()).toBeDisabled();
    expect(officialButton()).toBeEnabled();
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
    expect(screen.getByText("Official races from the MCP, or your own view from this browser.")).toBeInTheDocument();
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
  mockRelay(async (url, events, _deps, onProgress) => {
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
    await waitFor(() => expect(raceAll).toHaveBeenCalledTimes(2));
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
    expect(within(banner).getByRole("button", { name: "Run official race" })).toBeInTheDocument();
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
    expect(raceAll).not.toHaveBeenCalled();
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
    mockRelay(async (url, events, _deps, onProgress) => {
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
  mockRelay(async (url, events, _deps, onProgress) => {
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

describe("warm race on the Speedometer", () => {
  it("signs one warm-up ping with the scored pings and shows it as an unscored marker on each lane", async () => {
    mockRelay(async (url, events, _deps, onProgress) => {
      const run: RelayRun = {
        url,
        connectMs: 300,
        readMs: 60,
        error: null,
        warmup: { n: 0, writeMs: 140, deliverMs: 150, ok: true, message: "" },
        pings: events.map((_, i) => ({ n: i + 1, writeMs: 60, deliverMs: url.includes("performant") ? 62 : 110, ok: true, message: "" })),
      };
      onProgress?.({ url, stage: "done", total: events.length, run });
      return run;
    });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await screen.findByTestId("finish");
    const [, events, warmup] = vi.mocked(raceAll).mock.calls[0];
    expect(events).toHaveLength(5);
    expect(warmup.kind).toBe(PROBE_KIND);
    expect(verifyEvent(warmup)).toBe(true);
    expect(warmup.pubkey).toBe(events[0].pubkey);
    expect(warmup.tags).toEqual(events[0].tags);
    expect(events.map((e) => e.id)).not.toContain(warmup.id);

    const segs = segmentsOf("performant.tollbooth-dpyc.org");
    expect(segs.map((s) => s.getAttribute("data-state"))).toEqual(["warmup", "delivered", "delivered", "delivered", "delivered", "delivered"]);
    expect(segs[0]).toHaveAttribute("title", "Warm-up ping: 150 ms, not scored");
    // The lane length is the five scored pings only: the 150 ms warm-up is not added.
    expect(screen.getByTestId("segments-performant.tollbooth-dpyc.org")).toHaveAttribute("data-total-ms", "310.0");
    expect(screen.getByTestId("readout-performant.tollbooth-dpyc.org")).toHaveTextContent("5/5 · 62 ms");
    expect(screen.getByTestId("legend-warmup")).toHaveAttribute("data-visible", "true");
  });

  it("marks a relay that could not get ready as not started, without missed-ping penalties", async () => {
    mockRelay(async (url, events, _deps, onProgress) => {
      const down = url.includes("offchain");
      const run: RelayRun = down
        ? { url, connectMs: null, readMs: null, error: "could not connect", pings: [], warmup: null, notStarted: true }
        : {
            url,
            connectMs: 100,
            readMs: 50,
            error: null,
            warmup: { n: 0, writeMs: 60, deliverMs: 60, ok: true, message: "" },
            pings: events.map((_, i) => ({ n: i + 1, writeMs: 60, deliverMs: 70, ok: true, message: "" })),
          };
      onProgress?.({ url, stage: down ? "not-started" : "done", total: events.length, run });
      return run;
    });
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    await screen.findByTestId("finish");
    expect(screen.getByTestId("readout-offchain.pub")).toHaveTextContent("not started");
    expect(segmentsOf("offchain.pub").filter((s) => s.getAttribute("data-state") === "missed")).toHaveLength(0);
    expect(screen.getByTestId("segments-offchain.pub")).toHaveAttribute("data-total-ms", "0.0");
    expect(screen.getByText(/offchain\.pub: not started \(could not connect\)/)).toBeInTheDocument();
    expect(screen.getByTestId("gauge-offchain.pub")).toHaveTextContent("not started");
    // The relays that started still decide the race.
    expect(screen.getByTestId("finish")).toHaveTextContent("round-trip p50");
  });
});

describe("nostr.watch links on the Speedometer", () => {
  const listedState = (scope: HTMLElement, host: string) => {
    const link = within(scope).getByTestId("nostr-watch-" + host);
    return { listed: link.getAttribute("data-listed"), dim: link.classList.contains("nostr-watch-link-dim"), href: link.getAttribute("href") };
  };

  it("gives every Race Track lane a nostr.watch icon, dimmed for PerformantRelay and the viewer's own relay", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Choose relays" }));
    const panel = await screen.findByTestId("picker-panel");
    fireEvent.click(screen.getByRole("button", { name: "Remove relay.primal.net" }));
    fireEvent.change(within(panel).getByRole("textbox", { name: /Your own relay/ }), { target: { value: "wss://mine.example:8443/inbox" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Use" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Done" }));

    const ghost = screen.getByTestId("sample-preview");
    await waitFor(() => expect(listedState(ghost, "relay.snort.social").listed).toBe("true"));
    expect(listedState(ghost, "relay.snort.social")).toEqual({
      listed: "true",
      dim: false,
      href: "https://nostr.watch/relays/wss/relay.snort.social/",
    });
    expect(listedState(ghost, "offchain.pub").listed).toBe("true");
    expect(listedState(ghost, "performant.tollbooth-dpyc.org")).toEqual({
      listed: "false",
      dim: true,
      href: "https://nostr.watch/relays/wss/performant.tollbooth-dpyc.org/",
    });
    expect(listedState(ghost, "mine.example:8443/inbox")).toEqual({
      listed: "false",
      dim: true,
      href: "https://nostr.watch/relays/wss/mine.example:8443/inbox/",
    });
    expect(within(ghost).getByRole("link", { name: "PerformantRelay: not yet listed on nostr.watch", hidden: true })).toBeInTheDocument();
    // The icon is a sibling of the lane button, so the lane keeps its own click.
    const lane = within(ghost).getByTestId("lane-relay.snort.social");
    expect(lane.parentElement).toHaveClass("race-row");
    expect(lane.querySelector("a")).toBeNull();
  });

  it("keeps the nostr.watch icons on the live Race Track after a race", async () => {
    show();
    await waitFor(() => expect(runButton()).toBeEnabled());
    fireEvent.click(runButton());
    const live = await screen.findByTestId("live-race");
    await waitFor(() => expect(live).toHaveAttribute("data-phase", "done"));
    expect(within(live).getAllByTestId(/^nostr-watch-/).map((a) => [a.dataset.testid, a.dataset.listed])).toEqual([
      ["nostr-watch-performant.tollbooth-dpyc.org", "false"],
      ["nostr-watch-relay.snort.social", "true"],
      ["nostr-watch-offchain.pub", "true"],
      ["nostr-watch-relay.primal.net", "true"],
    ]);
  });

  it("dims Race Track icons for the verified fallback relays, which no monitor reported", async () => {
    vi.mocked(discoverPublicRelays).mockRejectedValue(new Error("offline"));
    show();
    const ghost = await screen.findByTestId("sample-preview");
    await waitFor(() => expect(discoverPublicRelays).toHaveBeenCalled());
    expect(listedState(ghost, "relay.snort.social")).toMatchObject({ listed: "false", dim: true });
    expect(listedState(ghost, "relay.primal.net")).toMatchObject({ listed: "false", dim: true });
  });

  it("puts the same icon on Top 5 rows, dimmed when the relay is not in discovery", async () => {
    vi.mocked(getRaceLeaderboard).mockResolvedValue({
      success: true,
      size: 5,
      window_days: 30,
      board: [
        entry(1, "wss://performant.tollbooth-dpyc.org", 61.5),
        entry(2, "wss://relay.snort.social", 103),
        entry(3, "wss://stranger.example", 140),
      ],
    });
    show();
    const rows = await screen.findAllByTestId("board-row");
    await waitFor(() => expect(listedState(rows[1], "relay.snort.social").listed).toBe("true"));
    expect(listedState(rows[0], "performant.tollbooth-dpyc.org")).toMatchObject({ listed: "false", dim: true });
    expect(listedState(rows[2], "stranger.example")).toMatchObject({ listed: "false", dim: true });
    expect(within(rows[1]).getByRole("link", { name: "Open relay.snort.social on nostr.watch" })).toHaveAttribute(
      "href",
      "https://nostr.watch/relays/wss/relay.snort.social/",
    );
  });

  it("thanks nostr.watch under the picker's discovery source line", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Choose relays" }));
    const panel = await screen.findByTestId("picker-panel");
    const credit = within(panel).getByTestId("nostr-watch-credit");
    expect(credit.previousElementSibling).toBe(within(panel).getByTestId("picker-source"));
    expect(within(credit).getByRole("link", { name: "nostr.watch" })).toHaveAttribute("href", "https://nostr.watch/");
  });
});
