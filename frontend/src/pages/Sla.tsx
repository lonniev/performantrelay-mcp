/** Live metrics the relay reports about itself, and what it carries. Public. */

import { RefreshButton, tourTarget, useTimezone, useTour } from "@tollbooth-dpyc/web/react";
import MetricsNotice from "../components/MetricsNotice.tsx";
import SlaStrip from "../components/SlaStrip.tsx";
import StatTile from "../components/StatTile.tsx";
import { formatUnix } from "../lib/dates.ts";
import { useRelayMetrics } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

export default function Sla() {
  const t = useT();
  const [, zone] = useTimezone();
  useTour("sla");
  const { data: m, error, loading, refresh } = useRelayMetrics();
  return (
    <div className="page grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{t("sla.title")}</h1>
          <p className="mt-1 text-sm text-[var(--tb-muted)]">{t("sla.lead")}</p>
        </div>
        <RefreshButton onRefresh={refresh} busy={loading} label={t("common.refresh")} classNames={{ root: "chip" }} />
      </div>
      <MetricsNotice metrics={m} error={error} />
      {m && (
        <>
          <section className="card grid gap-3 p-5" {...tourTarget("sla.latency")}>
            <SlaStrip metrics={m} />
            <p className="text-xs text-[var(--tb-muted)]">
              {t("sla.samples", { count: m.latency_samples.toLocaleString() })} · {t("sla.since", { when: formatUnix(m.started_at, zone) })}
            </p>
          </section>
          <section className="card grid gap-3 p-5" {...tourTarget("sla.counters")}>
            <h2 className="text-lg font-medium">{t("sla.counters")}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <StatTile label={t("sla.accepted")} value={m.events.accepted.toLocaleString()} />
              <StatTile label={t("sla.billed")} value={m.events.billed.toLocaleString()} />
              <StatTile label={t("sla.inbound")} value={m.events.inbound_unbilled.toLocaleString()} tip={t("sla.inboundTip")} />
              <StatTile label={t("sla.rejected")} value={m.events.rejected.toLocaleString()} />
              <StatTile label={t("sla.stored")} value={m.stored_events.toLocaleString()} />
              <StatTile label={t("sla.price")} value={t("sla.pricePer", { sats: m.sats_per_1000_events.toLocaleString() })} />
            </div>
          </section>
          <section className="card grid gap-3 p-5">
            <h2 className="text-lg font-medium">{t("sla.policy")}</h2>
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("sla.kinds")}</th>
                    <th>{t("sla.protocol")}</th>
                    <th>{t("sla.retention")}</th>
                  </tr>
                </thead>
                <tbody>
                  {m.policy.map((row) => (
                    <tr key={row.kinds}>
                      <td className="font-mono">{row.kinds}</td>
                      <td>{row.protocol}</td>
                      <td>{row.retention}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
