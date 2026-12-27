/** Three compact steps: Tollbooth Credits become a relay event budget, which billed publishes draw down. */

import { Fragment } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Coins, Radio, Send } from "lucide-react";
import { RELAY_URL } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

const STEPS = [
  { id: "credits", Icon: Coins, to: "/wallet" },
  { id: "tranche", Icon: Radio, to: null },
  { id: "publish", Icon: Send, to: null },
] as const;

export default function UsageFlow() {
  const t = useT();
  return (
    <section className="card grid gap-3 p-4 sm:p-5" aria-labelledby="usage-flow-title" data-testid="usage-flow">
      <h2 id="usage-flow-title" className="text-sm font-medium uppercase tracking-[0.08em] text-[var(--tb-muted)]">
        {t("usage.flow.title")}
      </h2>
      <ol className="flow-steps">
        {STEPS.map(({ id, Icon, to }, i) => (
          <Fragment key={id}>
            {i > 0 && (
              <li className="flow-arrow" aria-hidden>
                <ArrowRight size={18} />
              </li>
            )}
            <li className="flow-step">
              <span className="flow-icon">
                <Icon size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  <span className="mr-1 text-[var(--tb-accent)]">{i + 1}.</span>
                  {to ? (
                    <Link to={to} className="hover:underline">
                      {t(`usage.flow.${id}.title`)}
                    </Link>
                  ) : (
                    t(`usage.flow.${id}.title`)
                  )}
                </p>
                <p className="mt-0.5 text-xs leading-snug text-[var(--tb-muted)]">{t(`usage.flow.${id}.says`, { relay: RELAY_URL })}</p>
              </div>
            </li>
          </Fragment>
        ))}
      </ol>
    </section>
  );
}
