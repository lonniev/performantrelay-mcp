/** What the Keys page configures: which pubkeys may publish on this npub's relay event budget. */

import { Bot, UserRound } from "lucide-react";
import { RELAY_URL } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

const CARDS = [
  { id: "you", Icon: UserRound },
  { id: "service", Icon: Bot },
] as const;

export default function KeysExplainer() {
  const t = useT();
  return (
    <section className="card grid gap-3 p-4 sm:p-5" data-testid="keys-explainer">
      <p className="text-sm">{t("keys.explain.lead", { relay: RELAY_URL })}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {CARDS.map(({ id, Icon }) => (
          <article key={id} className="keys-explain-card">
            <span className="flow-icon">
              <Icon size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-medium">{t(`keys.explain.${id}.title`)}</h2>
              <p className="mt-0.5 text-xs leading-snug text-[var(--tb-muted)]">{t(`keys.explain.${id}.says`)}</p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
