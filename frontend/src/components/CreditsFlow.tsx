/** Four compact steps: buy credit tranches, spend them on Nostr event capacity, use it, replenish. */

import { Fragment } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, RefreshCw, Send, Ticket, Zap, type LucideIcon } from "lucide-react";
import { RELAY_URL } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

const STEPS: { id: "buy" | "spend" | "use" | "replenish"; Icon: LucideIcon; to: string | null }[] = [
  { id: "buy", Icon: Zap, to: null },
  { id: "spend", Icon: Ticket, to: "/usage" },
  { id: "use", Icon: Send, to: null },
  { id: "replenish", Icon: RefreshCw, to: null },
];

export default function CreditsFlow() {
  const t = useT();
  return (
    <ol className="credits-steps" aria-label={t("wallet.flow.label")} data-testid="credits-flow">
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
                    {t(`wallet.flow.${id}.title`)}
                  </Link>
                ) : (
                  t(`wallet.flow.${id}.title`)
                )}
              </p>
              <p className="mt-0.5 text-xs leading-snug text-[var(--tb-muted)]">{t(`wallet.flow.${id}.says`, { relay: RELAY_URL })}</p>
            </div>
          </li>
        </Fragment>
      ))}
    </ol>
  );
}
