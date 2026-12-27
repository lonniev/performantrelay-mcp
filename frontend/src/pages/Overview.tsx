/** The front door: what the relay is, its URL, its live SLA, and a 100-sat trial. */

import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Gauge, ShieldCheck, Zap } from "lucide-react";
import { LanguageChooser, QuoteScroller, ThemeToggle, tourTarget, useTour } from "@tollbooth-dpyc/web/react";
import CopyBox from "../components/CopyBox.tsx";
import MetricsNotice from "../components/MetricsNotice.tsx";
import RelayBudget from "../components/RelayBudget.tsx";
import SlaStrip from "../components/SlaStrip.tsx";
import { RELAY_URL, TRANCHES } from "../lib/relay.ts";
import { shuffledQuotes } from "../lib/quotes.ts";
import { useRelayAccount, useRelayMetrics } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

const CARDS = [
  { id: "bus", Icon: ShieldCheck },
  { id: "billing", Icon: Zap },
  { id: "proof", Icon: Gauge },
] as const;

export default function Overview({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  useTour("overview");
  const sla = useRelayMetrics();
  const account = useRelayAccount(signedIn);
  const trial = `/usage?sats=${TRANCHES[0]}`;
  const lines = useMemo(() => shuffledQuotes(t), [t]);
  return (
    <div className="page grid gap-5">
      <section className="hero hero-art hero-painted card" {...tourTarget("overview.hero")}>
        <img
          className="hero-picture"
          src="/images/use-cases/approval.webp"
          alt={t("overview.heroAlt")}
          width={960}
          height={720}
          decoding="async"
          fetchPriority="high"
        />
        <div className="hero-words grid gap-3">
          <div>
            <h1 className="hero-title">{t("app.brand")}</h1>
            <p className="hero-tagline">{t("app.tagline")}</p>
            <p className="hero-lead">{t("overview.lead")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={signedIn ? trial : "/signin"} className="chip chip-accent">
              {t("overview.trial")}
            </Link>
            <Link to="/sla" className="chip">
              {t("overview.seeSla")}
            </Link>
            <Link to="/guide" className="chip">
              {t("nav.guide")}
            </Link>
          </div>
        </div>
      </section>

      {signedIn && account.data && (
        <div {...tourTarget("overview.budget")}>
          <RelayBudget account={account.data} />
        </div>
      )}

      <section className="card grid gap-4 p-5" {...tourTarget("overview.relay")}>
        <CopyBox label={t("overview.relayUrl")} value={RELAY_URL} tip={t("overview.relayUrlTip")} />
        <div className="grid gap-3" {...tourTarget("overview.sla")}>
          {sla.data && <SlaStrip metrics={sla.data} />}
          <MetricsNotice metrics={sla.data} error={sla.error} />
        </div>
      </section>

      <section className="grid gap-3 md:grid-cols-3">
        {CARDS.map(({ id, Icon }) => (
          <article key={id} className="card p-4">
            <h2 className="flex items-center gap-2 font-medium">
              <Icon size={18} aria-hidden className="text-[var(--tb-accent)]" />
              {t(`overview.card.${id}.title`)}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--tb-muted)]">{t(`overview.card.${id}.says`)}</p>
          </article>
        ))}
      </section>

      <QuoteScroller
        quotes={lines}
        heading={t("app.quotes")}
        intervalMs={7000}
        classNames={{
          root: "px-2 text-center",
          heading: "text-xs uppercase leading-snug tracking-[0.12em] text-[var(--tb-muted)] sm:tracking-[0.16em]",
          figure: "mx-auto flex min-h-[6.5rem] max-w-xl flex-col justify-center gap-2",
          text: "text-[15px] italic leading-relaxed",
          mark: "text-[var(--tb-accent)]",
          author: "text-[11px] uppercase tracking-[0.18em] text-[var(--tb-muted)]",
        }}
      />

      {!signedIn && (
        <div className="flex flex-col gap-2">
          <LanguageChooser classNames={{ root: "flex flex-wrap gap-1.5", chip: "chip", active: "chip chip-on" }} />
          <ThemeToggle fallback="system" classNames={{ root: "flex flex-wrap gap-1.5", chip: "chip", active: "chip chip-on" }} />
        </div>
      )}
    </div>
  );
}
