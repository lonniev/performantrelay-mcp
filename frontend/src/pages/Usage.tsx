/** Remaining relay usage, and buying more with a quick-pick tranche. */

import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { formatSats } from "@tollbooth-dpyc/web";
import { useBalance } from "@tollbooth-dpyc/web/react";
import AccountTiles from "../components/AccountTiles.tsx";
import FieldLabel from "../components/FieldLabel.tsx";
import { eventsFor, MAX_PURCHASE_SATS, MIN_PURCHASE_SATS, purchaseRelayUsage, TRANCHES, validPurchase } from "../lib/relay.ts";
import { useRelayAccount } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

type TranchePick = (typeof TRANCHES)[number] | "custom";

function initialPick(param: string | null): { pick: TranchePick; custom: string } {
  const n = Number(param);
  if ((TRANCHES as readonly number[]).includes(n)) return { pick: n as TranchePick, custom: "" };
  if (validPurchase(n)) return { pick: "custom", custom: String(n) };
  return { pick: TRANCHES[0], custom: "" };
}

export default function Usage() {
  const t = useT();
  const [params] = useSearchParams();
  const account = useRelayAccount();
  const balance = useBalance();
  const start = initialPick(params.get("sats"));
  const [pick, setPick] = useState<TranchePick>(start.pick);
  const [custom, setCustom] = useState(start.custom);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sats = pick === "custom" ? Number(custom) : pick;
  const ok = validPurchase(sats);
  const msatsPerEvent = account.data?.msats_per_event ?? 0;
  const events = ok ? eventsFor(sats, msatsPerEvent) : null;

  const buy = async () => {
    setBusy(true);
    setDone(null);
    setError(null);
    try {
      const out = await purchaseRelayUsage(sats);
      setDone(t("usage.done", { sats: formatSats(out.sats_purchased) }));
      await Promise.all([account.refresh(), balance.refresh()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const label = (n: number) => (n === TRANCHES[0] ? `${t("usage.trial")} · ${formatSats(n)}` : formatSats(n));

  return (
    <div className="page grid max-w-4xl gap-4">
      <h1 className="text-2xl font-semibold">{t("usage.title")}</h1>
      {account.data && <AccountTiles account={account.data} />}
      {account.error && <p className="card p-4 text-sm">{account.error}</p>}

      <section className="card grid gap-4 p-5">
        <h2 className="text-lg font-medium">{t("usage.buy")}</h2>
        <div className="grid gap-2">
          <FieldLabel label={t("usage.tranche")} tip={t("usage.trancheTip")} />
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("usage.tranche")}>
            {TRANCHES.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={pick === n}
                className={pick === n ? "chip chip-on" : "chip"}
                onClick={() => setPick(n)}
              >
                {label(n)}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={pick === "custom"}
              className={pick === "custom" ? "chip chip-on" : "chip"}
              onClick={() => setPick("custom")}
            >
              {t("usage.custom")}
            </button>
          </div>
        </div>
        {pick === "custom" && (
          <div className="grid max-w-xs gap-1">
            <FieldLabel htmlFor="custom-sats" label={t("usage.customSats")} tip={t("usage.customTip")} />
            <input
              id="custom-sats"
              className="field"
              type="number"
              inputMode="numeric"
              min={MIN_PURCHASE_SATS}
              max={MAX_PURCHASE_SATS}
              step={1}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
            />
          </div>
        )}
        {events !== null && <p className="text-sm text-[var(--tb-muted)]">{t("usage.buys", { count: events.toLocaleString() })}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="chip chip-accent" disabled={!ok || busy} onClick={() => void buy()}>
            {busy ? t("usage.working") : t("usage.submit", { sats: ok ? formatSats(sats) : "…" })}
          </button>
          <Link to="/wallet" className="text-sm underline">
            {t("usage.lowCredits")}
          </Link>
        </div>
        {done && <p className="text-sm text-[var(--tb-ok)]" role="status">{done}</p>}
        {error && <p className="text-sm text-[var(--tb-danger)]" role="alert">{error}</p>}
      </section>
    </div>
  );
}
