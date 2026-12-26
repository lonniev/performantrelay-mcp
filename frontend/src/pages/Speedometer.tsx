/** A live race from this browser: PerformantRelay against public relays. */

import { useState } from "react";
import { Link } from "react-router-dom";
import { Trophy } from "lucide-react";
import type { VerifiedEvent } from "nostr-tools";
import { defaultSigner } from "@tollbooth-dpyc/web";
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

export default function Speedometer() {
  const t = useT();
  const account = useRelayAccount();
  const signer = defaultSigner();
  const [rivals, setRivals] = useState<string[]>([...PUBLIC_RELAYS]);
  const [custom, setCustom] = useState("");
  const [pings, setPings] = useState<number>(DEFAULT_PINGS);
  const [phase, setPhase] = useState<"idle" | "signing" | "racing">("idle");
  const [runs, setRuns] = useState<RelayRun[]>([]);
  const [error, setError] = useState<string | null>(null);

  const funded = account.data ? account.data.funded && account.data.status === "active" : true;
  const toggle = (url: string) => setRivals((r) => (r.includes(url) ? r.filter((x) => x !== url) : [...r, url]));
  const addCustom = () => {
    const url = custom.trim();
    if (isRelayUrl(url) && url !== RELAY_URL && !rivals.includes(url)) setRivals((r) => [...r, url]);
    setCustom("");
  };

  const race = async () => {
    if (!signer) return;
    setError(null);
    setRuns([]);
    try {
      setPhase("signing");
      const pubkey = await signer.getPublicKey();
      const events: VerifiedEvent[] = [];
      for (let n = 1; n <= pings; n++) events.push(await signer.signEvent(probeTemplate(pubkey, n)));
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

  return (
    <div className="page grid gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("speed.title")}</h1>
        <p className="mt-1 text-sm text-[var(--tb-muted)]">{t("speed.lead")}</p>
      </div>

      {!signer && <p className="card p-4 text-sm">{t("speed.needSigner")}</p>}
      {signer && !funded && (
        <div className="card flex flex-wrap items-center gap-3 p-4 text-sm">
          <span>{t("speed.needFunding")}</span>
          <Link to={`/usage?sats=${TRANCHES[0]}`} className="chip chip-accent">
            {t("speed.fund")}
          </Link>
        </div>
      )}

      <section className="card grid gap-4 p-5">
        <div className="grid gap-2">
          <FieldLabel label={t("speed.relays")} tip={t("speed.relaysTip")} />
          <div className="flex flex-wrap gap-2">
            <span className="chip chip-on">{RELAY_URL.replace("wss://", "")}</span>
            {[...new Set([...PUBLIC_RELAYS, ...rivals])].map((url) => (
              <button
                key={url}
                type="button"
                aria-pressed={rivals.includes(url)}
                className={rivals.includes(url) ? "chip chip-on" : "chip"}
                onClick={() => toggle(url)}
              >
                {url.replace("wss://", "")}
              </button>
            ))}
          </div>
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
        <div>
          <button
            type="button"
            className="chip chip-accent"
            disabled={!signer || !funded || phase !== "idle"}
            onClick={() => void race()}
          >
            {phase === "signing" ? t("speed.signing", { count: pings }) : phase === "racing" ? t("speed.running") : t("speed.run")}
          </button>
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
                  {s.url.replace(/^wss?:\/\//, "")}
                </span>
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
