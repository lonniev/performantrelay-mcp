/** The signed-in patron's Tollbooth balance in the nav; a tap opens Credits. */

import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { Zap } from "lucide-react";
import { useBalance, useLanguageLocale } from "@tollbooth-dpyc/web/react";
import { useT } from "../i18n/index.ts";

export default function BalanceChip() {
  const t = useT();
  const locale = useLanguageLocale();
  const { pathname } = useLocation();
  const { sats, refresh } = useBalance();
  const seen = useRef<string | null>(null);

  // A purchase on another page spends credits without publishing a new
  // figure, so re-read on navigation; /wallet reads fresh by itself.
  useEffect(() => {
    const previous = seen.current;
    seen.current = pathname;
    if (previous === null || pathname === "/wallet") return;
    void refresh();
  }, [pathname, refresh]);

  return (
    <Link to="/wallet" className="chip tabular-nums" title={t("nav.balanceTitle")}>
      <Zap size={14} aria-hidden />
      {sats === null ? t("nav.balanceUnknown") : t("nav.balance", { sats: sats.toLocaleString(locale) })}
    </Link>
  );
}
