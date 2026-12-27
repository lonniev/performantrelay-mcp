/** One metric across every raced relay, as p50 bars with the p95 marked. */

import { barPercent, formatMs } from "../lib/stats.ts";

export interface BarRow {
  url: string;
  p50: number | null;
  p95?: number | null;
  lead: boolean;
  /** The relay the visitor is inspecting; its row is highlighted. */
  selected?: boolean;
}

export default function LatencyBars({ title, rows }: { title: string; rows: readonly BarRow[] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.p50 ?? 0, r.p95 ?? 0]));
  return (
    <figure className="grid gap-2">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      {rows.map((r) => (
        <div
          key={r.url}
          className={r.selected ? "bar-row bar-row-selected" : "bar-row"}
          data-selected={r.selected ? "true" : undefined}
        >
          <span className="truncate font-mono text-xs" title={r.url}>
            {r.url.replace(/^wss?:\/\//, "")}
          </span>
          <span className="bar-track" aria-hidden>
            <span className={r.lead ? "bar bar-lead" : "bar"} style={{ width: `${barPercent(r.p50, max)}%` }} />
            {r.p95 !== undefined && r.p95 !== null && <span className="bar-p95" style={{ left: `${barPercent(r.p95, max)}%` }} />}
          </span>
          <span className="text-right text-xs tabular-nums">
            {formatMs(r.p50)}
            {r.p95 !== undefined && <span className="text-[var(--tb-muted)]"> / {formatMs(r.p95)}</span>}
          </span>
        </div>
      ))}
    </figure>
  );
}
