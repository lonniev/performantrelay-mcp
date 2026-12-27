/**
 * Usage & Tutorial: one page with a compact segmented switcher.
 *
 * /usage shows Usage for a signed-in patron (the Tutorial for a visitor),
 * /usage?tab=tutorial or /guide opens the Tutorial, and /usage?tab=usage
 * opens Usage (a short sign-in card for visitors).
 */

import { Link, useLocation, useSearchParams } from "react-router-dom";
import { BookOpen, LogIn, Zap } from "lucide-react";
import { useSession, useTour } from "@tollbooth-dpyc/web/react";
import Guide from "./Guide.tsx";
import Usage from "./Usage.tsx";
import { useT } from "../i18n/index.ts";

export type HubTab = "usage" | "tutorial";

export function hubTab(pathname: string, tab: string | null, signedIn: boolean): HubTab {
  if (pathname.replace(/\/+$/, "") === "/guide" || tab === "tutorial") return "tutorial";
  if (tab === "usage") return "usage";
  return signedIn ? "usage" : "tutorial";
}

export default function UsageHub({ tutorial = false }: { tutorial?: boolean }) {
  const t = useT();
  const session = useSession();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const tab = hubTab(tutorial ? "/guide" : pathname, params.get("tab"), session.signedIn);
  useTour(tab === "tutorial" ? "guide" : "usage", { ready: tab === "tutorial" || session.signedIn });

  const sats = params.get("sats");
  const usageTo = sats ? `/usage?tab=usage&sats=${encodeURIComponent(sats)}` : "/usage?tab=usage";
  const tabs: { id: HubTab; to: string; label: string; Icon: typeof Zap }[] = [
    { id: "usage", to: usageTo, label: t("nav.usage"), Icon: Zap },
    { id: "tutorial", to: "/usage?tab=tutorial", label: t("nav.guide"), Icon: BookOpen },
  ];

  return (
    <div className="grid">
      <div className="page hub-switch-row pb-0">
        <nav className="hub-switch" aria-label={t("hub.tabs")} data-testid="usage-tutorial-switch">
          {tabs.map(({ id, to, label, Icon }) => (
            <Link
              key={id}
              to={to}
              className={tab === id ? "hub-tab hub-tab-on" : "hub-tab"}
              aria-current={tab === id ? "page" : undefined}
              data-testid={`hub-tab-${id}`}
            >
              <Icon size={15} aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
      </div>
      {tab === "tutorial" ? (
        <Guide />
      ) : session.signedIn ? (
        <Usage />
      ) : (
        <div className="page grid max-w-4xl gap-4">
          <section className="card grid gap-3 p-5" data-testid="usage-signin">
            <h1 className="text-2xl font-semibold">{t("usage.title")}</h1>
            <p className="text-sm leading-relaxed text-[var(--tb-muted)]">{t("hub.signInSays")}</p>
            <div className="flex flex-wrap gap-2">
              <Link to="/signin" className="chip chip-accent">
                <LogIn size={15} aria-hidden />
                {t("nav.signIn")}
              </Link>
              <Link to="/usage?tab=tutorial" className="chip">
                <BookOpen size={15} aria-hidden />
                {t("nav.guide")}
              </Link>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
