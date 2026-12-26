/** A live race from this browser: PerformantRelay against public relays. */

import { useState } from "react";
import { Link } from "react-router-dom";
import { Gauge, Lock, Trophy } from "lucide-react";
import { generateSecretKey, type VerifiedEvent } from "nostr-tools";
import { defaultSigner, npubToHex, secretKeySigner, type Signer } from "@tollbooth-dpyc/web";
import { useSession } from "@tollbooth-dpyc/web/react";
import FieldLabel from "../components/FieldLabel.tsx";
import LatencyBars, { type BarRow } from "../components/LatencyBars.tsx";
import { RELAY_URL, TRANCHES } from "../lib/relay.ts";
import {
  DEFAULT_PINGS,
  isRelayUrl,
  leader,
  probeTemplate,
  PUBLIC_RELAYS,
  raceRelay,
  summarize,
  type RelayRun,
  type RelaySummary,
} from "../lib/speedometer.ts";
import { useRelayAccount } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

const PING_CHOICES = [DEFAULT_PINGS, 10, 20] as const;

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

export default function Speedometer() {
  const t = useT();
  const session = useSession();
  const account = useRelayAccount();
  const patronHex = patronHexOf(session.npub);
  const [rivals, setRivals] = useState<string[]>([...PUBLIC_RELAYS]);
  const [custom, setCustom] = useState("");
  const [pings, setPings] = useState<number>(DEFAULT_PINGS);
  const [phase, setPhase] = useState<"idle" | "signing" | "racing">("idle");
  const [runs, setRuns] = useState<RelayRun[]>([]);
  const [error, setError] = useState<string | null>(null);

  const funded = account.data ? account.data.funded && account.data.status === "active" : true;
  const ready = patronHex !== null && funded && phase === "idle";
  const relayCount = 1 + rivals.length;
  const toggle = (url: string) => setRivals((r) => (r.includes(url) ? r.filter((x) => x !== url) : [...r, url]));
  const addCustom = () => {
    const url = custom.trim();
    if (isRelayUrl(url) && url !== RELAY_URL && !rivals.includes(url)) setRivals((r) => [...r, url]);
    setCustom("");
  };

  const race = async () => {
    if (!patronHex) return;
    setError(null);
    setRuns([]);
    try {
      setPhase("signing");
      const { signer } = raceSigner();
      const author = await signer.getPublicKey();
      const events: VerifiedEvent[] = [];
      for (let n = 1; n <= pings; n++) {
        events.push(await signer.signEvent(probeTemplate(author, n, undefined, patronHex)));
      }
      setPhase("racing");
      setRuns(await Promise.all([RELAY_URL, ...rivals].map((url) => raceRelay(url, events))));
      void account.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPhase("idle");
    }
  };

  const summaries = runs.map(summarize);
  const lead = leader(summaries);
  const bars = (p50: (s: RelaySummary) => number | null, p95?: (s: RelaySummary) => number | null): BarRow[] =>
    summaries.map((s) => ({ url: s.url, p50: p50(s), p95: p95?.(s), lead: s.url === lead }));
  const competition = [...new Set([...PUBLIC_RELAYS, ...rivals])].filter((url) => url !== RELAY_URL);

  return (
    <div className="page grid gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("speed.title")}</h1>
        <p className="mt-1 text-sm text-[var(--tb-muted)]">{t("speed.lead")}</p>
      </div>

      {session.signedIn && !patronHex && <p className="card p-4 text-sm">{t("speed.needSigner")}</p>}
      {patronHex && !funded && (
        <div className="card flex flex-wrap items-center gap-3 p-4 text-sm">
          <span>{t("speed.needFunding")}</span>
          <Link to={`/usage?sats=${TRANCHES[0]}`} className="chip chip-accent">
            {t("speed.fund")}
          </Link>
        </div>
      )}

      <section className="card grid gap-5 p-5">
        <div className="grid gap-2" data-testid="subject">
          <FieldLabel label={t("speed.subject")} tip={t("speed.subjectTip")} />
          <div
            className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
            style={{
              borderColor: "var(--tb-accent)",
              background: "color-mix(in srgb, var(--tb-accent) 8%, var(--tb-surface))",
            }}
          >
            <Gauge size={16} aria-hidden className="text-[var(--tb-accent)]" />
            <span className="font-semibold">PerformantRelay</span>
            <span className="font-mono text-sm text-[var(--tb-muted)]">{host(RELAY_URL)}</span>
            <span className="status-badge badge-active ml-auto inline-flex items-center gap-1">
              <Lock size={12} aria-hidden />
              {t("speed.always")}
            </span>
          </div>
        </div>

        <div className="grid gap-2" data-testid="competition">
          <FieldLabel label={t("speed.competition")} tip={t("speed.competitionTip")} />
          <div className="flex flex-wrap gap-2">
            {competition.map((url) => (
              <button
                key={url}
                type="button"
                aria-pressed={rivals.includes(url)}
                className={rivals.includes(url) ? "chip chip-on" : "chip"}
                onClick={() => toggle(url)}
              >
                {host(url)}
              </button>
            ))}
          </div>
          <div className="grid max-w-md gap-1">
            <FieldLabel htmlFor="custom-relay" label={t("speed.custom")} tip={t("speed.customTip")} />
            <div className="flex gap-2">
              <input
                id="custom-relay"
                className="field font-mono"
                placeholder="wss://"
                spellCheck={false}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addCustom()}
              />
              <button type="button" className="chip" disabled={!isRelayUrl(custom)} onClick={addCustom}>
                {t("speed.add")}
              </button>
            </div>
          </div>
        </div>

        <div className="grid gap-2">
          <FieldLabel label={t("speed.pings")} tip={t("speed.pingsTip")} />
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("speed.pings")}>
            {PING_CHOICES.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={pings === n}
                className={pings === n ? "chip chip-on" : "chip"}
                onClick={() => setPings(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-[var(--tb-line)] pt-4">
          <button type="button" className="chip chip-accent" disabled={!ready} onClick={() => void race()}>
            {phase === "signing" ? t("speed.signing", { count: pings }) : phase === "racing" ? t("speed.running") : t("speed.run")}
          </button>
          <span className="text-sm text-[var(--tb-muted)]" data-testid="race-plan">
            {t("speed.plan", { relays: relayCount, pings })}
          </span>
        </div>
        {error && <p className="text-sm text-[var(--tb-danger)]" role="alert">{error}</p>}
      </section>

      {summaries.length > 0 && (
        <section className="card grid gap-5 p-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <LatencyBars title={`${t("speed.write")} · p50 / p95`} rows={bars((s) => s.writeP50, (s) => s.writeP95)} />
            <LatencyBars title={`${t("speed.deliver")} · p50 / p95`} rows={bars((s) => s.deliverP50, (s) => s.deliverP95)} />
            <LatencyBars title={t("speed.read")} rows={bars((s) => s.readMs)} />
            <LatencyBars title={t("speed.connect")} rows={bars((s) => s.connectMs)} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {summaries.map((s) => (
              <div key={s.url} className="stat-tile">
                <span className="flex items-center gap-1 truncate font-mono text-xs" title={s.url}>
                  {s.url === lead && <Trophy size={12} aria-label={t("speed.fastest")} className="text-[var(--tb-accent)]" />}
                  {host(s.url)}
                </span>
                {s.url === RELAY_URL && <span className="text-xs text-[var(--tb-accent)]">{t("speed.subject")}</span>}
                <span className="stat-value">{s.successPct}%</span>
                <span className="text-xs text-[var(--tb-muted)]">{t("speed.success")}</span>
              </div>
            ))}
          </div>
          {runs.filter((r) => r.error).map((r) => (
            <p key={r.url} className="text-sm text-[var(--tb-danger)]">
              {t("speed.failed", { relay: r.url, error: r.error ?? "" })}
            </p>
          ))}
          <RawPings runs={runs} />
        </section>
      )}
    </div>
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
