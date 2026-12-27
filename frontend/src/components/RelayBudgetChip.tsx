/** The signed-in npub's remaining relay event budget, beside the Tollbooth Credits chip in the header. */

import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { Radio } from "lucide-react";
import { formatSats } from "@tollbooth-dpyc/web";
import { useLanguageLocale } from "@tollbooth-dpyc/web/react";
import { useRelayAccount } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

export default function RelayBudgetChip() {
  const t = useT();
  const locale = useLanguageLocale();
  const { pathname } = useLocation();
  const account = useRelayAccount();
  const refresh = account.refresh;
  const seen = useRef<string | null>(null);

  // Buying usage or publishing changes the budget without telling the header.
  useEffect(() => {
    const previous = seen.current;
    seen.current = pathname;
    if (previous === null || previous === pathname) return;
    void refresh();
  }, [pathname, refresh]);

  const data = account.data;
  const sats = data ? formatSats(data.remaining_sats) : "—";
  const events = data ? (data.estimated_events_remaining ?? 0).toLocaleString(locale) : "—";
  const title = t("nav.relayBudgetTitle", { sats, events });
  return (
    <Link to="/usage" className="chip relay-chip tabular-nums" title={title} aria-label={title} data-testid="relay-budget-chip">
      <Radio size={14} aria-hidden className="text-[var(--tb-accent)]" />
      <span className="relay-chip-label">{t("nav.relayBudgetLabel")}</span>
      {t("nav.balance", { sats })}
    </Link>
  );
}
