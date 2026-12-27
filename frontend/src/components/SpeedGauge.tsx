/** A live analog-style dial for one relay in the race. */

import { formatMs } from "../lib/stats.ts";
import type { Ping, RaceStage } from "../lib/speedometer.ts";
import { useT } from "../i18n/index.ts";

/** The dial runs from 0 ms (left, fast) to this (right, slow). */
export const DIAL_MAX_MS = 500;

const CX = 100;
const CY = 100;
const R = 80;

/** Point on the dial for a share 0–1 of the scale: 0 is the left end, 1 the right. */
function point(share: number, radius: number): [number, number] {
  const a = Math.PI * (1 - Math.min(1, Math.max(0, share)));
  return [CX + radius * Math.cos(a), CY - radius * Math.sin(a)];
}

function arc(from: number, to: number, radius = R): string {
  const [x1, y1] = point(from, radius);
  const [x2, y2] = point(to, radius);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Needle angle in degrees: -90 points left (0 ms), +90 points right (DIAL_MAX_MS or more). */
export function needleAngle(ms: number | null): number {
  if (ms === null || !Number.isFinite(ms)) return -90;
  return -90 + 180 * Math.min(1, Math.max(0, ms / DIAL_MAX_MS));
}

export interface GaugeProps {
  url: string;
  subject: boolean;
  stage: RaceStage | "waiting";
  pings: readonly Ping[];
  total: number;
  /** The figure the needle shows: the latest ping while racing, p50 when finished. */
  valueMs: number | null;
  deliveredPct: number | null;
  error: string | null;
  leader: boolean;
  /** This relay's timings are the ones shown in the Network Stages diagram. */
  selected?: boolean;
  /** Makes the dial a button that selects this relay for the diagram and metrics. */
  onSelect?: () => void;
}

const host = (url: string) => url.replace(/^wss?:\/\//, "");

export default function SpeedGauge({
  url,
  subject,
  stage,
  pings,
  total,
  valueMs,
  deliveredPct,
  error,
  leader,
  selected = false,
  onSelect,
}: GaugeProps) {
  const t = useT();
  const done = stage === "done";
  const status = stage === "not-started"
    ? t("speed.notStarted")
    : error
    ? t("speed.unreachable")
    : stage === "waiting"
      ? t("speed.waiting")
      : stage === "connecting"
        ? t("speed.connecting")
        : stage === "ready"
          ? t("speed.ready")
              : stage === "warmup"
              ? t("speed.warmup")
        : done
          ? t("speed.finished")
          : pings.length === 0
            ? t("speed.listening")
            : t("speed.lap", { lap: Math.min(total, pings.length + 1), total });
  const angle = needleAngle(valueMs);
  const deliveredTone =
    deliveredPct === null ? "var(--tb-muted)" : deliveredPct === 100 ? "var(--tb-ok)" : deliveredPct >= 60 ? "#e0a526" : "var(--tb-danger)";

  const className = ["gauge", onSelect ? "gauge-pick" : "", selected ? "gauge-selected" : ""].filter(Boolean).join(" ");
  const style = subject
    ? { borderColor: "var(--tb-accent)", background: "color-mix(in srgb, var(--tb-accent) 7%, var(--tb-surface))" }
    : undefined;
  const body = (
    <>
      <div className="gauge-head">
        <span className="gauge-name font-mono text-xs" title={url}>
          {subject ? "PerformantRelay" : host(url)}
        </span>
        {(subject || (leader && done)) && (
          <span className="gauge-badges">
            {subject && <span className="status-badge badge-active">{t("speed.subject")}</span>}
            {leader && done && <span className="status-badge badge-active">{t("speed.fastest")}</span>}
          </span>
        )}
      </div>
      {subject && <span className="-mt-1 truncate font-mono text-[0.7rem] text-[var(--tb-muted)]">{host(url)}</span>}

      <svg viewBox="0 0 200 118" className="gauge-dial" role="img" aria-label={`${host(url)}: ${formatMs(valueMs)}`}>
        <path d={arc(0, 1)} className="gauge-track" />
        <path d={arc(0, 0.3)} stroke="var(--tb-ok)" className="gauge-zone" />
        <path d={arc(0.3, 0.7)} stroke="#e0a526" className="gauge-zone" />
        <path d={arc(0.7, 1)} stroke="var(--tb-danger)" className="gauge-zone" />
        {[0, 0.25, 0.5, 0.75, 1].map((s) => {
          const [x1, y1] = point(s, R - 9);
          const [x2, y2] = point(s, R - 3);
          return <line key={s} x1={x1} y1={y1} x2={x2} y2={y2} className="gauge-tick" />;
        })}
        <text x={CX - R} y={CY + 14} className="gauge-label" textAnchor="middle">0</text>
        <text x={CX + R} y={CY + 14} className="gauge-label" textAnchor="middle">{DIAL_MAX_MS}+</text>
        <g
          className="gauge-needle"
          data-testid="needle"
          data-angle={angle.toFixed(1)}
          style={{ transform: `rotate(${angle.toFixed(2)}deg)`, transformOrigin: `${CX}px ${CY}px` }}
        >
          <line x1={CX} y1={CY} x2={CX} y2={CY - R + 12} stroke={subject ? "var(--tb-accent)" : "var(--tb-ink)"} />
        </g>
        <circle cx={CX} cy={CY} r={5} fill={subject ? "var(--tb-accent)" : "var(--tb-ink)"} />
      </svg>

      <div className="gauge-readout tabular-nums" data-testid="readout">
        {formatMs(valueMs)}
        {done && valueMs !== null && <span className="ml-1 text-xs font-normal text-[var(--tb-muted)]">p50</span>}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
        <span className="gauge-pill tabular-nums" style={{ color: deliveredTone, borderColor: deliveredTone }} data-testid="delivered">
          {t("speed.success")} {deliveredPct === null ? "—" : `${deliveredPct}%`}
        </span>
        <span className="text-[var(--tb-muted)]" data-testid="status" aria-live="polite">
          {status}
        </span>
      </div>

      <div className="gauge-laps" aria-label={t("speed.laps")}>
        {Array.from({ length: total }, (_, i) => {
          const p = pings[i];
          const ms = p ? (p.deliverMs ?? p.writeMs) : null;
          const h = p ? (ms === null ? 100 : 18 + 82 * Math.min(1, ms / DIAL_MAX_MS)) : 0;
          const color = !p ? "transparent" : p.ok ? "var(--tb-ok)" : "var(--tb-danger)";
          return (
            <span key={i} className="gauge-lap" data-testid="lap-dot" data-state={p ? (p.ok ? "delivered" : "missed") : "pending"}>
              <span style={{ height: `${h}%`, background: color }} />
            </span>
          );
        })}
      </div>
    </>
  );
  if (onSelect) {
    return (
      <button
        type="button"
        className={className}
        data-testid={`gauge-${host(url)}`}
        data-stage={stage}
        data-selected={selected}
        aria-pressed={selected}
        aria-label={t("speed.selectRelay", { relay: subject ? "PerformantRelay" : host(url) })}
        onClick={onSelect}
        style={style}
      >
        {body}
      </button>
    );
  }
  return (
    <div className={className} data-testid={`gauge-${host(url)}`} data-stage={stage} style={style}>
      {body}
    </div>
  );
}
