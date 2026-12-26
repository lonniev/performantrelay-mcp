/** The relay's own p50/p95, uptime and open sockets, as four tiles. */

import { formatMs, formatUptime } from "../lib/stats.ts";
import type { RelayMetrics } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";
import StatTile from "./StatTile.tsx";

export default function SlaStrip({ metrics }: { metrics: RelayMetrics }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <StatTile label={t("sla.p50")} value={formatMs(metrics.accept_latency_p50_ms)} tip={t("sla.p50Tip")} />
      <StatTile label={t("sla.p95")} value={formatMs(metrics.accept_latency_p95_ms)} tip={t("sla.p95Tip")} />
      <StatTile label={t("sla.uptime")} value={formatUptime(metrics.uptime_seconds)} />
      <StatTile label={t("sla.sockets")} value={metrics.active_sockets.toLocaleString()} />
    </div>
  );
}
