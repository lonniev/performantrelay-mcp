/**
 * Why the live SLA figures are missing: the metrics call failed, or the relay
 * has accepted no billed or measured events since its current wake window began.
 */

import type { RelayMetrics } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

export function latencyPending(m: Pick<RelayMetrics, "latency_samples" | "accept_latency_p50_ms">): boolean {
  return m.latency_samples === 0 || m.accept_latency_p50_ms === null;
}

export default function MetricsNotice({ metrics, error }: { metrics: RelayMetrics | null; error: string | null }) {
  const t = useT();
  if (error) {
    return (
      <p className="metrics-note" role="status" data-testid="metrics-unreachable">
        {t("sla.unreachable")}
      </p>
    );
  }
  if (metrics && latencyPending(metrics)) {
    return (
      <p className="metrics-note" role="status" data-testid="metrics-pending">
        {t("sla.noSamples")}
      </p>
    );
  }
  return null;
}
