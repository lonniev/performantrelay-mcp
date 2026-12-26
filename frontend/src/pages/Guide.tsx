/** From a first trial tranche to a service in production. */

import { Link } from "react-router-dom";
import { Activity, Bot, Gauge, KeyRound, Link2, LogIn, Zap } from "lucide-react";
import { useT } from "../i18n/index.ts";

const STEPS = [
  { id: "signin", Icon: LogIn, to: "/signin" },
  { id: "trial", Icon: Zap, to: "/usage?sats=100" },
  { id: "url", Icon: Link2, to: null },
  { id: "keys", Icon: KeyRound, to: "/keys" },
  { id: "race", Icon: Gauge, to: "/speedometer" },
  { id: "watch", Icon: Activity, to: "/sla" },
] as const;

export default function Guide() {
  const t = useT();
  return (
    <div className="page grid max-w-3xl gap-5">
      <div>
        <h1 className="text-2xl font-semibold">{t("guide.title")}</h1>
        <p className="mt-1 text-sm text-[var(--tb-muted)]">{t("guide.intro")}</p>
      </div>
      <ol className="grid gap-3">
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
              <p className="mt-1 text-sm text-[var(--tb-muted)]">{t(`guide.step.${id}.says`)}</p>
            </div>
          </li>
        ))}
      </ol>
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
