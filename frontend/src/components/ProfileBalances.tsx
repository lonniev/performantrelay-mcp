/** Both balances on the Profile page: the relay event budget and the Tollbooth Credits wallet. */

import { Link } from "react-router-dom";
import { Coins, Radio } from "lucide-react";
import { formatSats } from "@tollbooth-dpyc/web";
import { useBalance, useLanguageLocale } from "@tollbooth-dpyc/web/react";
import { useRelayAccount } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

export default function ProfileBalances() {
  const t = useT();
  const locale = useLanguageLocale();
  const account = useRelayAccount();
  const wallet = useBalance();
  const data = account.data;
  const events = data ? (data.estimated_events_remaining ?? 0).toLocaleString(locale) : "—";
  return (
    <section className="grid gap-3 sm:grid-cols-2" data-testid="profile-balances" aria-label={t("profile.balances")}>
      <Link to="/usage" className="card profile-balance budget-relay grid gap-1 p-5" data-testid="profile-relay-budget">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Radio size={16} aria-hidden className="text-[var(--tb-accent)]" />
          {t("budget.relay")}
        </span>
        <span className="text-2xl font-semibold tabular-nums text-[var(--tb-accent)]">
          {data ? t("common.sats", { sats: formatSats(data.remaining_sats) }) : t("nav.balanceUnknown")}
        </span>
        <span className="text-xs text-[var(--tb-muted)]">{t("budget.eventsLeft", { count: events })}</span>
        <span className="text-xs underline">{t("profile.relayBudgetLink")}</span>
      </Link>
      <Link to="/wallet" className="card profile-balance budget-wallet grid gap-1 p-5" data-testid="profile-credits">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Coins size={16} aria-hidden className="text-[var(--uc-amber)]" />
          {t("budget.wallet")}
        </span>
        <span className="text-2xl font-semibold tabular-nums">
          {wallet.sats === null ? t("nav.balanceUnknown") : t("common.sats", { sats: formatSats(wallet.sats) })}
        </span>
        <span className="text-xs text-[var(--tb-muted)]">{t("budget.walletSays")}</span>
        <span className="text-xs underline">{t("profile.creditsLink")}</span>
      </Link>
    </section>
  );
}
