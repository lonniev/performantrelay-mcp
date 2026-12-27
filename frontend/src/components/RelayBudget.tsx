/**
 * The signed-in npub's prepaid relay event budget, told apart from the
 * Tollbooth Credits wallet that buys it.
 */

import { Link } from "react-router-dom";
import { Coins, Radio } from "lucide-react";
import { formatSats, shortNpub } from "@tollbooth-dpyc/web";
import { InfoTip, useBalance, useSession } from "@tollbooth-dpyc/web/react";
import StatusBadge from "./StatusBadge.tsx";
import { eventsFor, RELAY_URL, TRANCHES, type RelayAccount } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

/** Share of purchased sats still on the relay budget, 0–100. */
export function budgetPercent(account: Pick<RelayAccount, "remaining_sats" | "purchased_sats">): number {
  const purchased = account.purchased_sats ?? 0;
  if (purchased <= 0) return account.remaining_sats > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((account.remaining_sats / purchased) * 100)));
}

export default function RelayBudget({ account }: { account: RelayAccount }) {
  const t = useT();
  const session = useSession();
  const wallet = useBalance();
  const purchased = account.purchased_sats ?? 0;
  const consumed = Math.max(0, purchased - account.remaining_sats);
  const pct = budgetPercent(account);
  const eventsLeft = account.estimated_events_remaining ?? 0;
  const banner =
    account.status === "not_funded"
      ? t("usage.notFunded", { count: (eventsFor(TRANCHES[0], account.msats_per_event) ?? 0).toLocaleString() })
      : account.status === "exhausted"
        ? t("usage.exhausted")
        : account.status === "revoked"
          ? t("usage.revoked")
          : null;

  return (
    <section className="grid gap-3 md:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]" data-testid="relay-budget">
      <div className="card budget-relay grid gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-lg font-medium">
            <Radio size={18} aria-hidden className="text-[var(--tb-accent)]" />
            {t("budget.relay")}
            <InfoTip text={t("budget.relayTip")} label={t("common.infoAbout", { field: t("budget.relay") })} />
          </h2>
          <StatusBadge status={account.status} />
        </div>
        <p className="text-xs text-[var(--tb-muted)]">
          {t("budget.forNpub", { npub: shortNpub(session.npub) })} · <span className="whitespace-nowrap font-mono">{RELAY_URL}</span>
        </p>
        {banner && (
          <p className="text-sm" role="status">
            {banner}
          </p>
        )}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-3xl font-semibold tabular-nums text-[var(--tb-accent)]">
            {t("common.sats", { sats: formatSats(account.remaining_sats) })}
          </span>
          <span className="text-sm text-[var(--tb-muted)]">
            {t("budget.eventsLeft", { count: eventsLeft.toLocaleString() })}
          </span>
        </div>
        <div
          className="budget-bar"
          role="meter"
          aria-label={t("budget.relay")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={t("budget.barText", { pct, remaining: formatSats(account.remaining_sats), purchased: formatSats(purchased) })}
        >
          <span className="budget-bar-fill" style={{ width: `${pct}%` }} />
        </div>
        <dl className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt className="text-[var(--tb-muted)]">{t("usage.remaining")}</dt>
            <dd className="font-medium tabular-nums">{t("common.sats", { sats: formatSats(account.remaining_sats) })}</dd>
          </div>
          <div>
            <dt className="text-[var(--tb-muted)]">{t("budget.consumed")}</dt>
            <dd className="font-medium tabular-nums">{t("common.sats", { sats: formatSats(consumed) })}</dd>
          </div>
          <div>
            <dt className="text-[var(--tb-muted)]">{t("usage.purchased")}</dt>
            <dd className="font-medium tabular-nums">{t("common.sats", { sats: formatSats(purchased) })}</dd>
          </div>
        </dl>
        <p className="text-xs text-[var(--tb-muted)]">
          {t("usage.billed")}: <span className="tabular-nums">{account.events_billed.toLocaleString()}</span>
        </p>
      </div>

      <div className="card budget-wallet grid content-start gap-2 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-lg font-medium">
          <Coins size={18} aria-hidden className="text-[var(--uc-amber)]" />
          {t("budget.wallet")}
          <InfoTip text={t("budget.walletTip")} label={t("common.infoAbout", { field: t("budget.wallet") })} />
        </h2>
        <span className="text-3xl font-semibold tabular-nums">
          {wallet.sats === null ? t("nav.balanceUnknown") : t("common.sats", { sats: formatSats(wallet.sats) })}
        </span>
        <p className="text-sm text-[var(--tb-muted)]">{t("budget.walletSays")}</p>
        <Link to="/wallet" className="chip mt-1 justify-self-start">
          {t("budget.topUp")}
        </Link>
      </div>
    </section>
  );
}
