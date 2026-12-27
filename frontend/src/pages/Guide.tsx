/** The Tutorial: from signing in with your npub to benchmarking the relay. */

import { Link } from "react-router-dom";
import { Activity, BookOpen, Bot, Coins, Gauge, KeyRound, Link2, LogIn, Zap } from "lucide-react";
import { tourTarget, useTour } from "@tollbooth-dpyc/web/react";
import { RELAY_URL } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

const STEPS = [
  { id: "signin", Icon: LogIn, to: "/signin" },
  { id: "credits", Icon: Coins, to: "/wallet" },
  { id: "tranche", Icon: Zap, to: "/usage?sats=100" },
  { id: "keys", Icon: KeyRound, to: "/keys" },
  { id: "url", Icon: Link2, to: null },
  { id: "race", Icon: Gauge, to: "/speedometer" },
] as const;

export default function Guide() {
  const t = useT();
  useTour("guide");
  return (
    <div className="page grid max-w-3xl gap-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <BookOpen size={22} aria-hidden className="text-[var(--tb-accent)]" />
          {t("guide.title")}
        </h1>
        <p className="mt-1 text-sm text-[var(--tb-muted)]">{t("guide.intro")}</p>
      </div>
      <ol className="grid gap-3" {...tourTarget("guide.steps")}>
        {STEPS.map(({ id, Icon, to }, i) => (
          <li key={id} className="card flex gap-3 p-4">
            <span className="step-number" aria-hidden>
              {i + 1}
            </span>
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 font-medium">
                <Icon size={16} aria-hidden className="text-[var(--tb-accent)]" />
                {to ? (
                  <Link to={to} className="hover:underline">
                    {t(`guide.step.${id}.title`)}
                  </Link>
                ) : (
                  t(`guide.step.${id}.title`)
                )}
              </h2>
              <p className="mt-1 text-sm text-[var(--tb-muted)]">{t(`guide.step.${id}.says`, { relay: RELAY_URL })}</p>
              {id === "race" && (
                <Link to="/sla" className="mt-2 inline-flex items-center gap-1 text-sm underline">
                  <Activity size={14} aria-hidden />
                  {t("guide.step.race.sla")}
                </Link>
              )}
            </div>
          </li>
        ))}
      </ol>
      <section className="card grid gap-2 p-5" {...tourTarget("guide.tutorial")}>
        <h2 className="font-medium">{t("guide.live.title")}</h2>
        <p className="text-sm leading-relaxed text-[var(--tb-muted)]">{t("guide.live.says")}</p>
        <Link to="/profile" className="chip justify-self-start">
          {t("nav.profile")}
        </Link>
      </section>
      <section className="card grid gap-2 p-5">
        <h2 className="flex items-center gap-2 font-medium">
          <Bot size={16} aria-hidden className="text-[var(--tb-accent)]" />
          {t("guide.agents.title")}
        </h2>
        <p className="font-mono text-xs leading-relaxed">{t("guide.agents.says")}</p>
      </section>
    </div>
  );
}
