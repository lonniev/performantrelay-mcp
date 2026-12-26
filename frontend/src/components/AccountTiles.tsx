/** The patron's relay account as tiles, with a one-line state banner when it can't write. */

import { Link } from "react-router-dom";
import { formatSats } from "@tollbooth-dpyc/web";
import StatTile from "./StatTile.tsx";
import StatusBadge from "./StatusBadge.tsx";
import { eventsFor, TRANCHES, type RelayAccount } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

export default function AccountTiles({ account }: { account: RelayAccount }) {
  const t = useT();
  const banner =
    account.status === "not_funded"
      ? t("usage.notFunded", { count: (eventsFor(TRANCHES[0], account.msats_per_event) ?? 0).toLocaleString() })
      : account.status === "exhausted"
        ? t("usage.exhausted")
        : account.status === "revoked"
          ? t("usage.revoked")
          : null;
  return (
    <section className="card grid gap-3 p-5">
      <div className="flex items-center gap-2">
        <StatusBadge status={account.status} />
        {banner && <p className="text-sm">{banner}</p>}
        {account.status === "not_funded" && (
          <Link to={`/usage?sats=${TRANCHES[0]}`} className="chip chip-accent ml-auto">
            {t("speed.fund")}
          </Link>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label={t("usage.remaining")} value={t("common.sats", { sats: formatSats(account.remaining_sats) })} />
        <StatTile
          label={t("usage.estimated")}
          value={(account.estimated_events_remaining ?? 0).toLocaleString()}
          tip={t("usage.estimatedTip")}
        />
        <StatTile label={t("usage.billed")} value={account.events_billed.toLocaleString()} />
        <StatTile label={t("usage.purchased")} value={t("common.sats", { sats: formatSats(account.purchased_sats ?? 0) })} />
      </div>
    </section>
  );
}
