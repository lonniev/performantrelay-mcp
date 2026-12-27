/**
 * The Speedometer: PerformantRelay against public relays. The official race
 * runs on the MCP and feeds the leaderboard; a race from this browser is
 * "Your view" and is never recorded.
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import { Eye, Flag, Gauge, Lock, Trophy } from "lucide-react";
import { generateSecretKey, type VerifiedEvent } from "nostr-tools";
import { defaultSigner, npubToHex, secretKeySigner, type Signer } from "@tollbooth-dpyc/web";
import { tourTarget, useSession, useTimezone, useTour } from "@tollbooth-dpyc/web/react";
import FieldLabel from "../components/FieldLabel.tsx";
import Leaderboard from "../components/Leaderboard.tsx";
import LatencyBars, { type BarRow } from "../components/LatencyBars.tsx";
import NetworkStages from "../components/NetworkStages.tsx";
import NostrWatchLink from "../components/NostrWatchLink.tsx";
import RelayPicker from "../components/RelayPicker.tsx";
import SpeedGauge from "../components/SpeedGauge.tsx";
import { formatUnix } from "../lib/dates.ts";
import { officialRun, replayOfficial } from "../lib/officialRace.ts";
import { formatMs } from "../lib/stats.ts";
import { loadPicks, PICK_COUNT, savePicks, type Picks } from "../lib/competitors.ts";
import { listedOnNostrWatch } from "../lib/nostrWatch.ts";
import { RELAY_URL, runOfficialRace, TRANCHES, type DiscoveredRelay, type OfficialRace } from "../lib/relay.ts";
import {
  DEFAULT_PINGS,
  PING_COUNTS,
  raceLeader,
  raceTrack,
  probeTemplate,
  PUBLIC_RELAYS,
  raceAll,
  summarize,
  type RaceStage,
  type RelayRun,
  type RelaySummary,
} from "../lib/speedometer.ts";
import { usePublicRelays, useRaceLeaderboard, useRelayAccount } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

const host = (url: string) => url.replace(/^wss?:\/\//, "");

/** The signed-in patron's hex pubkey, or null when the session has none. */
function patronHexOf(npub: string): string | null {
  try {
    return npub ? npubToHex(npub) : null;
  } catch {
    return null;
  }
}

/**
 * Who signs the pings. A key this browser holds (session key or NIP-07
 * extension) when there is one; otherwise a throwaway key made for this race.
 * Signing in by DM (Pricing Studio on an iPad, say) leaves no key in the
 * browser, and `defaultSigner()` is then null even though the patron is
 * signed in. Either way the pings name the patron in their p tag, which is
 * what PerformantRelay admits when the author is not the patron or a child key.
 */
export function raceSigner(local: Signer | null = defaultSigner()): { signer: Signer; throwaway: boolean } {
  if (local) return { signer: local, throwaway: false };
  return { signer: secretKeySigner(generateSecretKey()), throwaway: true };
}

interface LiveRelay {
  run: RelayRun;
  stage: RaceStage | "waiting";
}

/** The verified competitors, listed while relay discovery is loading or unavailable. */
const VERIFIED: DiscoveredRelay[] = PUBLIC_RELAYS.map((url) => ({ url, name: "", monitors: 0, rtt_open_ms: null, verified: true }));

const emptyRun = (url: string): RelayRun => ({ url, connectMs: null, readMs: null, pings: [], error: null });

/**
 * Example timings for the ghosted sample preview shown before a live race.
 * Illustrative only: never mixed into a live race.
 */
const SAMPLE_TIMINGS: Record<string, { connect: number; read: number; write: number; deliver: number }> = {
  [RELAY_URL]: { connect: 46, read: 38, write: 104, deliver: 162 },
  "wss://relay.snort.social": { connect: 188, read: 121, write: 176, deliver: 298 },
  "wss://offchain.pub": { connect: 236, read: 149, write: 193, deliver: 341 },
  "wss://relay.primal.net": { connect: 164, read: 112, write: 158, deliver: 271 },
};
const SAMPLE_JITTER = [-9, 5, 0, 7, -3, 11, -6, 2, 8, -4, 3, -7, 6, -1, 10, -5, 4, -8, 1, 9];

export function sampleRun(url: string, pings: number): RelayRun {
  const base = SAMPLE_TIMINGS[url] ?? { connect: 210, read: 135, write: 182, deliver: 315 };
  return {
    url,
    connectMs: base.connect,
    readMs: base.read,
    error: null,
    pings: Array.from({ length: pings }, (_, i) => {
      const d = SAMPLE_JITTER[i % SAMPLE_JITTER.length];
      return { n: i + 1, writeMs: base.write + d, deliverMs: base.deliver + d, ok: true, message: "" };
    }),
  };
}

/** The latency a ping is judged by on the dial: delivery when it arrived, else the write. */
const pingMs = (p: RelayRun["pings"][number]) => p.deliverMs ?? p.writeMs;

export default function Speedometer() {
  const t = useT();
  useTour("speedometer");
  const [, zone] = useTimezone();
  const session = useSession();
  const account = useRelayAccount(session.signedIn);
  const patronHex = patronHexOf(session.npub);
  const directory = usePublicRelays();
  const discovered = directory.data?.relays.length ? directory.data.relays : VERIFIED;
  const leaderboard = useRaceLeaderboard();
  const [picks, setPicksState] = useState<Picks>(loadPicks);
  const setPicks = (next: Picks) => {
    setPicksState(next);
    savePicks(next);
  };
  const rivals = picks.relays;
  /** One line about how the last official race went onto the leaderboard. */
  const [boardStatus, setBoardStatus] = useState<string | null>(null);
  const [pings, setPings] = useState<number>(DEFAULT_PINGS);
  /** "official" while the MCP is running the race; its replay then runs as "racing". */
  const [phase, setPhase] = useState<"idle" | "official" | "signing" | "preparing" | "racing" | "done">("idle");
  /** Whose race is on the track: the MCP's official race, or this browser's own view. */
  const [source, setSource] = useState<"official" | "yours" | null>(null);
  const [official, setOfficial] = useState<OfficialRace | null>(null);
  const [order, setOrder] = useState<string[]>([]);
  const [live, setLive] = useState<Record<string, LiveRelay>>({});
  const [total, setTotal] = useState<number>(DEFAULT_PINGS);
  const [error, setError] = useState<string | null>(null);
  /** A relay the visitor clicked to inspect; null means follow the default (PerformantRelay, or the winner once finished). */
  const [selectedRelayUrl, setSelectedRelayUrl] = useState<string | null>(null);

  const funded = account.data ? account.data.funded && account.data.status === "active" : true;
  const busy = phase === "official" || phase === "signing" || phase === "preparing" || phase === "racing";
  const picked = rivals.length === PICK_COUNT;
  const ready = patronHex !== null && funded && !busy && picked;
  /** The MCP races only relays discovery lists, so a custom pick keeps the race to this browser. */
  const listedPicks = rivals.every((u) => discovered.some((r) => r.url === u));
  const officialReady = session.signedIn && !busy && picked && listedPicks;
  const relayCount = 1 + rivals.length;

  /** Clears the track for a new race from `from`; a new race also clears any manual lane pick. */
  const startRace = (from: "official" | "yours") => {
    setError(null);
    setSelectedRelayUrl(null);
    setBoardStatus(null);
    setSource(from);
    setOfficial(null);
    const urls = [RELAY_URL, ...rivals];
    setOrder(urls);
    setTotal(pings);
    setLive(Object.fromEntries(urls.map((u) => [u, { run: emptyRun(u), stage: "waiting" as const }])));
    return urls;
  };

  /** How the official race went onto the leaderboard, in one line. */
  const recordedStatus = (out: OfficialRace): string => {
    const board = out.leaderboard;
    if (!board.recorded) return out.leader === null ? t("board.notEligible") : t("board.submitFailed", { error: board.reason ?? "" });
    const best = Object.entries(board.ranked)
      .flatMap(([url, rank]) => (rank === null ? [] : [{ url, rank }]))
      .sort((a, b) => a.rank - b.rank)[0];
    return best
      ? t("board.submitted", { relay: best.url === RELAY_URL ? "PerformantRelay" : host(best.url), rank: best.rank })
      : t("board.submittedUnranked");
  };

  /** The official race: the MCP runs it from its own host and records it; the track then replays it. */
  const raceOfficial = async () => {
    startRace("official");
    setPhase("official");
    try {
      const out = await runOfficialRace(rivals, pings);
      const runs = out.relays.map(officialRun);
      setOfficial(out);
      setOrder(runs.map((r) => r.url));
      setTotal(out.pings);
      setPhase("racing");
      await replayOfficial(runs, (url, run, stage) => setLive((prev) => ({ ...prev, [url]: { run, stage } })));
      setPhase("done");
      setBoardStatus(recordedStatus(out));
      void leaderboard.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSource(null);
      setPhase("idle");
    }
  };

  /** Your view: the same warm race from this browser, never recorded. */
  const race = async () => {
    if (!patronHex) return;
    const urls = startRace("yours");
    try {
      setPhase("signing");
      const { signer } = raceSigner();
      const author = await signer.getPublicKey();
      const events: VerifiedEvent[] = [];
      for (let n = 1; n <= pings; n++) {
        events.push(await signer.signEvent(probeTemplate(author, n, undefined, patronHex)));
      }
      // Ping 0 is the warm-up: same kind, author and recipient, so the same subscription hears it.
      const warmup = await signer.signEvent(probeTemplate(author, 0, undefined, patronHex));
      // Warm race: every lane connects and subscribes first; the scored pings start together
      // only once every lane is ready or could not get ready.
      setPhase("preparing");
      await raceAll(urls, events, warmup, undefined, (p) => {
        if (p.stage === "warmup" || p.stage === "ping") setPhase("racing");
        setLive((prev) => ({ ...prev, [p.url]: { run: p.run, stage: p.stage } }));
      });
      setPhase("done");
      void account.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSource(null);
      setPhase("idle");
    }
  };

  const racing = phase === "racing" || phase === "official" || phase === "signing" || phase === "preparing";
  const finished = phase === "done";
  /** Before any live race (and again only if a race fails to start), show a ghosted sample of the finished cockpit. */
  const preview = phase === "idle";
  const liveShown = order.length > 0 && phase !== "idle";
  const shown = preview || liveShown;
  const previewOrder = [RELAY_URL, ...rivals];
  const previewLive: Record<string, LiveRelay> = preview
    ? Object.fromEntries(previewOrder.map((u) => [u, { run: sampleRun(u, pings), stage: "done" as const }]))
    : {};
  const viewOrder = preview ? previewOrder : order;
  const viewLive = preview ? previewLive : live;
  const viewTotal = preview ? pings : total;
  const runs = viewOrder.map((u) => viewLive[u]?.run ?? emptyRun(u));
  const summaries = runs.map(summarize);
  // Reliability first: a relay that missed any ping can never lead or win. Among relays that delivered
  // every ping, the lowest full round-trip p50 (publish -> subscriber) leads; ties go to the lowest total.
  const entries = viewOrder.map((u) => ({
    run: viewLive[u]?.run ?? emptyRun(u),
    done: preview || viewLive[u]?.stage === "done",
  }));
  const lead = raceLeader(entries, viewTotal, finished || preview);
  const track = raceTrack(entries, viewTotal);
  // Default: PerformantRelay during a race; the round-trip winner once finished (PerformantRelay if none delivered).
  const defaultSelection = finished || preview ? (lead ?? RELAY_URL) : RELAY_URL;
  const selected =
    !preview && selectedRelayUrl !== null && liveShown && order.includes(selectedRelayUrl)
      ? selectedRelayUrl
      : defaultSelection;
  const selectRelay = (url: string) => setSelectedRelayUrl(url);
  const bars = (p50: (s: RelaySummary) => number | null, p95?: (s: RelaySummary) => number | null): BarRow[] =>
    summaries.map((s) => ({ url: s.url, p50: p50(s), p95: p95?.(s), lead: s.url === lead, selected: s.url === selected }));
  const subjectUrls = viewOrder.filter((u) => u === RELAY_URL);
  const rivalUrls = viewOrder.filter((u) => u !== RELAY_URL);

  const gauge = (url: string) => {
    const entry = viewLive[url] ?? { run: emptyRun(url), stage: "waiting" as const };
    const { run, stage } = entry;
    const s = summarize(run);
    const last = run.pings.at(-1);
    const valueMs =
      stage === "done"
        ? s.deliverP50
        : last
          ? pingMs(last)
          : null;
    return (
      <SpeedGauge
        key={url}
        url={url}
        subject={url === RELAY_URL}
        stage={stage}
        pings={run.pings}
        total={viewTotal}
        valueMs={valueMs}
        deliveredPct={run.pings.length ? s.successPct : null}
        error={stage === "done" ? run.error : null}
        leader={url === lead}
        selected={url === selected}
        onSelect={preview ? undefined : () => selectRelay(url)}
      />
    );
  };

  const selectedEntry = shown ? viewLive[selected] : undefined;
  const diagramDone = finished || preview;
  const selectedRun = selectedEntry ? selectedEntry.run : null;
  const selectedSummary = selectedRun ? summarize(selectedRun) : null;
  const selectedStage: RaceStage | "waiting" | "idle" = shown ? (selectedEntry?.stage ?? "waiting") : "idle";

  return (
    <div className="page page-cockpit grid gap-3">
      <section className="card cockpit-bar" data-testid="cockpit-bar">
        <div className="cockpit-title">
          <h1 className="text-lg font-semibold leading-tight">{t("speed.title")}</h1>
          <p className="text-xs text-[var(--tb-muted)]">{t("speed.lead")}</p>
        </div>

        <div className="cockpit-group" data-testid="subject">
          <FieldLabel label={t("speed.subject")} tip={t("speed.subjectTip")} />
          <div
            className="cockpit-pill"
            style={{
              borderColor: "var(--tb-accent)",
              background: "color-mix(in srgb, var(--tb-accent) 8%, var(--tb-surface))",
            }}
          >
            <Gauge size={15} aria-hidden className="text-[var(--tb-accent)]" />
            <span className="font-semibold">PerformantRelay</span>
            <span className="hidden font-mono text-xs text-[var(--tb-muted)] 2xl:inline">{host(RELAY_URL)}</span>
            <span className="status-badge badge-active inline-flex items-center gap-1" title={t("speed.always")}>
              <Lock size={12} aria-hidden />
              <span className="hidden 2xl:inline">{t("speed.always")}</span>
            </span>
          </div>
        </div>

        <RelayPicker
          picks={picks}
          onChange={setPicks}
          relays={discovered}
          directory={directory.data}
          discoveryFailed={directory.error !== null}
          disabled={busy}
        />

        <div className="cockpit-group">
          <FieldLabel label={t("speed.pings")} tip={t("speed.pingsTip")} />
          <div className="flex gap-1.5" role="radiogroup" aria-label={t("speed.pings")}>
            {PING_COUNTS.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={pings === n}
                className={pings === n ? "chip chip-sm chip-on" : "chip chip-sm"}
                onClick={() => setPings(n)}
                disabled={busy}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="cockpit-run">
          <button
            type="button"
            {...tourTarget("speedometer.official")}
            className="chip chip-sm chip-accent race-run inline-flex items-center gap-1"
            disabled={!officialReady}
            title={t("speed.officialTip")}
            onClick={() => void raceOfficial()}
          >
            <Trophy size={13} aria-hidden />
            {phase === "official" ? t("speed.officialRunning") : t("speed.official")}
          </button>
          <button type="button" {...tourTarget("speedometer.run")} className="chip chip-sm race-run" disabled={!ready} onClick={() => void race()}>
            {source !== "yours" || phase === "done"
              ? t("speed.run")
              : phase === "signing"
                ? t("speed.signing", { count: pings })
                : phase === "preparing"
                  ? t("speed.preparing")
                  : t("speed.running")}
          </button>
          <span className="text-xs text-[var(--tb-muted)]" data-testid="race-plan">
            {!picked ? t("speed.needThree", { count: PICK_COUNT }) : listedPicks ? t("speed.plan", { relays: relayCount, pings }) : t("speed.officialListedOnly")}
          </span>
        </div>
        <Leaderboard
          vantage={leaderboard.data?.vantage ?? null}
          board={leaderboard.data?.board ?? null}
          error={leaderboard.error}
          loading={leaderboard.loading}
          status={boardStatus}
          listed={(url) => listedOnNostrWatch(url, discovered, picks.custom)}
        />
        {error && (
          <p className="basis-full text-sm text-[var(--tb-danger)]" role="alert">
            {error}
          </p>
        )}
      </section>

      {session.signedIn && !patronHex && <p className="card p-3 text-sm">{t("speed.needSigner")}</p>}
      {patronHex && !funded && (
        <div className="card flex flex-wrap items-center gap-3 p-3 text-sm">
          <span>{t("speed.needFunding")}</span>
          <Link to={`/usage?sats=${TRANCHES[0]}`} className="chip chip-accent">
            {t("speed.fund")}
          </Link>
        </div>
      )}

      {preview && (
        <section className="card sample-banner" data-testid="sample-preview-banner" role="note">
          <span className="sample-badge">
            <Eye size={14} aria-hidden />
            {t("speed.sampleBadge")}
          </span>
          <p className="text-sm">{t("speed.sampleSays")}</p>
          <span className="sample-actions">
            {!session.signedIn ? (
              <>
                <Link to="/signin" className="chip chip-sm chip-accent">
                  {t("nav.signIn")}
                </Link>
                <Link to={`/usage?sats=${TRANCHES[0]}`} className="chip chip-sm">
                  {t("speed.sampleBuy")}
                </Link>
              </>
            ) : officialReady ? (
              <button type="button" className="chip chip-sm chip-accent" onClick={() => void raceOfficial()}>
                {t("speed.official")}
              </button>
            ) : null}
          </span>
        </section>
      )}

      <section
        className={preview ? "card cockpit-main sample-ghost" : "card cockpit-main"}
        data-testid={preview ? "sample-preview" : "live-race"}
        data-phase={phase}
        inert={preview || undefined}
        aria-hidden={preview || undefined}
      >
        {liveShown && source && (
          <p className="race-source" data-testid="race-source" data-source={source} role="status">
            {source === "official" ? <Trophy size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
            {source === "yours"
              ? t("speed.sourceYours")
              : official
                ? t("speed.sourceOfficial", { vantage: official.vantage, when: formatUnix(Date.parse(official.started_at) / 1000, zone) })
                : t("speed.officialRunning")}
          </p>
        )}
        <div className="cockpit-top">
        {shown && (
        <div className="cockpit-hero">
          {shown && (
            <div className="grid content-start gap-2" data-testid="gauges-subject">
              <h2 className="text-xs font-medium uppercase tracking-wide text-[var(--tb-accent)]">{t("speed.subject")}</h2>
              {subjectUrls.map(gauge)}
            </div>
          )}
          {shown && (
            <div className="cockpit-right grid content-start gap-3">
            <div className="cockpit-track grid content-start gap-3">
              <RaceTrack
                order={viewOrder}
                track={track}
                summaries={summaries}
                lead={lead}
                racing={racing}
                selected={selected}
                onSelect={preview ? undefined : selectRelay}
                listed={(url) => listedOnNostrWatch(url, discovered, picks.custom)}
              />
              {diagramDone && <Finish summaries={summaries} lead={lead} />}
            </div>
        {shown && rivalUrls.length > 0 && (
          <div className="cockpit-rivals-row grid gap-2" data-testid="gauges-competition">
              <h2 className="text-xs font-medium uppercase tracking-wide text-[var(--tb-muted)]">{t("speed.competition")}</h2>
            <div className="cockpit-rivals">{rivalUrls.map(gauge)}</div>
          </div>
        )}
            </div>
          )}
        </div>
        )}
        <div className="cockpit-mid" {...tourTarget("speedometer.stages")}>
        <NetworkStages
          stage={selectedStage}
          run={selectedRun}
          summary={selectedSummary}
          relay={selected === RELAY_URL ? "PerformantRelay" : host(selected)}
          selectable={liveShown}
        />
        {shown && (
          <div className="cockpit-lower">
            <div className="metrics-matrix" data-testid={preview ? "metrics-sample" : finished ? "metrics" : "metrics-live"}>
              <LatencyBars title={`${t("speed.write")} · p50 / p95`} rows={bars((s) => s.writeP50, (s) => s.writeP95)} />
              <LatencyBars title={`${t("speed.deliver")} · p50 / p95`} rows={bars((s) => s.deliverP50, (s) => s.deliverP95)} />
              <LatencyBars title={t("speed.read")} rows={bars((s) => s.readMs)} />
              <LatencyBars title={t("speed.connect")} rows={bars((s) => s.connectMs)} />
            </div>
          </div>
        )}
        </div>
        </div>

        {finished && (
          <div className="grid gap-2" data-testid="results">
            {runs.filter((r) => r.error).map((r) => (
              <p key={r.url} className={r.notStarted ? "text-sm text-[var(--tb-muted)]" : "text-sm text-[var(--tb-danger)]"}>
                {r.notStarted
                  ? t("speed.notStartedWhy", { relay: r.url, error: r.error ?? "" })
                  : t("speed.failed", { relay: r.url, error: r.error ?? "" })}
              </p>
            ))}
            <RawPings runs={runs} />
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * Segmented completion-time lanes: each lane is split into one segment per
 * attempted ping, each segment as wide as that ping's round trip, so a shorter
 * lane finished sooner. Missed pings are drawn as hatched max-duration penalty
 * segments, and a relay with any miss can never lead.
 */
function RaceTrack({
  order,
  track,
  summaries,
  lead,
  racing,
  selected,
  onSelect,
  listed,
}: {
  order: readonly string[];
  track: ReturnType<typeof raceTrack>;
  summaries: readonly RelaySummary[];
  lead: string | null;
  racing: boolean;
  selected: string;
  /** Omitted in the sample preview, where lanes are not clickable. */
  onSelect?: (url: string) => void;
  /** Whether nostr.watch is likely to list the relay, which sets its icon's strength. */
  listed: (url: string) => boolean;
}) {
  const t = useT();
  const dense = track.lanes.some((l) => l.attempted > 10);
  return (
    <div className="grid gap-2" data-testid="race-track" data-penalty-ms={Math.round(track.maxDurationMs)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <Flag size={14} aria-hidden />
          {racing ? t("speed.trackLive") : t("speed.track")}
        </h2>
        <p className="race-legend" data-testid="race-legend">
          <span>{t("speed.trackLegend")}</span>
          <span className="race-legend-warmup" data-visible={track.lanes.some((l) => l.warmup !== "none")} data-testid="legend-warmup">
            <span className="race-seg race-seg-warmup race-legend-swatch" aria-hidden />
            {t("speed.warmup")}
          </span>
          <span className="race-legend-missed" data-visible={track.anyMissed}>
            <span className="race-seg race-seg-missed race-legend-swatch" aria-hidden />
            {t("speed.missed")}
          </span>
        </p>
      </div>
      {order.map((url) => {
        const lane = track.lanes.find((l) => l.url === url)!;
        const s = summaries.find((x) => x.url === url);
        const subject = url === RELAY_URL;
        const isSelected = url === selected;
        const laneClass = isSelected ? "race-lane race-lane-pick race-lane-selected" : "race-lane race-lane-pick";
        const incomplete = !lane.notStarted && (lane.missed > 0 || (lane.done && lane.delivered < lane.attempted));
        const readout = lane.notStarted
          ? t("speed.notStarted")
          : incomplete
          ? lane.delivered === 0
            ? `${lane.delivered}/${lane.attempted} · —`
            : `${lane.delivered}/${lane.attempted} · ${t("speed.missed")}`
          : `${lane.delivered}/${lane.attempted} · ${formatMs(s?.deliverP50 ?? null)}`;
        const laneTitle = t("speed.laneTotal", {
          relay: subject ? "PerformantRelay" : host(url),
          delivered: lane.delivered,
          attempted: lane.attempted,
          ms: formatMs(lane.totalMs),
        });
        const body = (
          <>
            <span className="flex min-w-0 items-center gap-1 truncate font-mono text-xs" title={url}>
              {url === lead && <Trophy size={12} aria-label={t("speed.leader")} className="shrink-0 text-[var(--tb-accent)]" />}
              {subject ? "PerformantRelay" : host(url)}
            </span>
            <span
              className={dense ? "race-road race-road-segments race-road-dense" : "race-road race-road-segments"}
              role="img"
              aria-label={laneTitle}
              data-testid={`segments-${host(url)}`}
              data-width={lane.widthPct.toFixed(2)}
              data-total-ms={lane.totalMs.toFixed(1)}
            >
              {lane.warmup !== "none" && (
                <span
                  className={lane.warmup === "missed" ? "race-seg race-seg-warmup race-seg-warmup-missed" : "race-seg race-seg-warmup"}
                  data-state="warmup"
                  data-warmup={lane.warmup}
                  data-ping="0"
                  title={
                    lane.warmupMs === null
                      ? t("speed.segWarmupMissed")
                      : t("speed.segWarmup", { ms: formatMs(lane.warmupMs) })
                  }
                />
              )}
              {lane.segments
                .filter((seg) => seg.state !== "pending")
                .map((seg) => (
                  <span
                    key={seg.n}
                    className={`race-seg race-seg-${seg.state}${subject && seg.state === "delivered" ? " race-seg-subject" : ""}`}
                    data-state={seg.state}
                    data-ping={seg.n}
                    data-ms={seg.ms.toFixed(1)}
                    style={{ width: `${lane.totalMs > 0 ? (seg.ms / Math.max(...track.lanes.map((l) => l.totalMs), 1)) * 100 : 0}%` }}
                    title={
                      seg.state === "missed"
                        ? t("speed.segMissed", { n: seg.n, ms: formatMs(track.maxDurationMs) })
                        : t("speed.segDelivered", { n: seg.n, ms: formatMs(seg.ms) })
                    }
                  />
                ))}
              <span className="race-finish" />
            </span>
            <span className="text-right text-xs tabular-nums" title={laneTitle} data-testid={`readout-${host(url)}`}>
              {readout}
            </span>
          </>
        );
        // The nostr.watch link sits beside the lane, not inside it: a link inside a button is invalid.
        return (
          <div key={url} className="race-row">
            {onSelect ? (
              <button
                type="button"
                className={laneClass}
                data-testid={`lane-${host(url)}`}
                data-selected={isSelected}
                aria-pressed={isSelected}
                aria-label={t("speed.selectRelay", { relay: subject ? "PerformantRelay" : host(url) })}
                onClick={() => onSelect(url)}
              >
                {body}
              </button>
            ) : (
              <div className={laneClass} data-testid={`lane-${host(url)}`} data-selected={isSelected}>
                {body}
              </div>
            )}
            <NostrWatchLink url={url} listed={listed(url)} />
          </div>
        );
      })}
    </div>
  );
}

/** A factual finish line: who led on full round-trip p50 (publish -> subscriber), and by how much over the next relay. */
function Finish({ summaries, lead }: { summaries: readonly RelaySummary[]; lead: string | null }) {
  const t = useT();
  if (!lead) {
    return (
      <p className="finish-callout finish-none" data-testid="finish" data-winner="none">
        {t("speed.noWinner")}
      </p>
    );
  }
  const winner = summaries.find((s) => s.url === lead)!;
  const others = summaries
    .filter((s) => s.url !== lead && s.deliverP50 !== null && s.successPct === 100)
    .sort((a, b) => (a.deliverP50 as number) - (b.deliverP50 as number));
  const next = others[0];
  const name = (url: string) => (url === RELAY_URL ? "PerformantRelay" : host(url));
  const text = next
    ? t("speed.wonBy", {
        winner: name(lead),
        ms: formatMs((next.deliverP50 as number) - (winner.deliverP50 as number)),
        runner: name(next.url),
      })
    : t("speed.wonAlone", { winner: name(lead), ms: formatMs(winner.deliverP50) });
  const delivered = summaries.every((s) => s.successPct === 100);
  return (
    <p className="finish-callout" data-testid="finish">
      <Trophy size={16} aria-hidden className="shrink-0 text-[var(--tb-accent)]" />
      <span>
        {text}
        {delivered && <span className="text-[var(--tb-muted)]"> · {t("speed.allDelivered")}</span>}
      </span>
    </p>
  );
}

/** Every millisecond, to one decimal, so a developer can check the bars. */
const exact = (ms: number | null) => (ms === null ? "—" : `${ms.toFixed(1)} ms`);

function RawPings({ runs }: { runs: readonly RelayRun[] }) {
  const t = useT();
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">{t("speed.raw")}</summary>
      <div className="mt-3 grid gap-4">
        {runs.map((run) => (
          <div key={run.url} className="overflow-x-auto">
            <p className="font-mono text-xs">
              {run.url} · {t("speed.connect")} {exact(run.connectMs)} · {t("speed.read")} {exact(run.readMs)}
            </p>
            <table className="data-table mt-1">
              <thead>
                <tr>
                  <th>{t("speed.ping")}</th>
                  <th>{t("speed.write")}</th>
                  <th>{t("speed.deliver")}</th>
                  <th>{t("speed.result")}</th>
                </tr>
              </thead>
              <tbody>
                {run.warmup && (
                  <tr data-testid="raw-warmup" className="text-[var(--tb-muted)]">
                    <td>{t("speed.warmup")}</td>
                    <td className="tabular-nums">{exact(run.warmup.writeMs)}</td>
                    <td className="tabular-nums">{exact(run.warmup.deliverMs)}</td>
                    <td className="font-mono text-xs">{run.warmup.message || (run.warmup.ok ? "OK" : "—")}</td>
                  </tr>
                )}
                {run.pings.map((p) => (
                  <tr key={p.n}>
                    <td>{p.n}</td>
                    <td className="tabular-nums">{exact(p.writeMs)}</td>
                    <td className="tabular-nums">{exact(p.deliverMs)}</td>
                    <td className="font-mono text-xs">{p.message || (p.ok ? "OK" : "—")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </details>
  );
}
