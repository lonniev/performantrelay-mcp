/**
 * Tours: the package's sign-in, wallet and account tours, plus one for each
 * PerformantRelay page. The live tutorial offers each page's tour once.
 */

import { accountTour, signInTour, walletTour, type Tour, type TourStep } from "@tollbooth-dpyc/web";
import { tr, type MessageKey, type Translate } from "../i18n/index.ts";

function step(t: Translate, target: string, extra: Partial<TourStep> = {}): TourStep {
  return {
    target,
    title: t(`tour.${target}.title` as MessageKey),
    says: t(`tour.${target}.says` as MessageKey),
    ...extra,
  };
}

export function tours(t: Translate = tr): Record<string, Tour> {
  return {
    signin: signInTour("signin"),
    wallet: walletTour("wallet"),
    account: accountTour("account", [step(t, "account.tutorial", { side: "top" })]),
    overview: {
      page: "overview",
      steps: [
        step(t, "overview.hero"),
        step(t, "overview.budget", { side: "top" }),
        step(t, "overview.relay"),
        step(t, "overview.sla", { side: "top" }),
      ],
    },
    usage: {
      page: "usage",
      steps: [
        step(t, "usage.flow"),
        step(t, "usage.budget"),
        step(t, "usage.tranches", { side: "top" }),
        step(t, "usage.buy", { side: "top" }),
      ],
    },
    keys: {
      page: "keys",
      steps: [
        step(t, "keys.explain"),
        step(t, "keys.you"),
        step(t, "keys.service", { side: "top" }),
        step(t, "keys.revoke", { side: "top" }),
      ],
    },
    speedometer: {
      page: "speedometer",
      steps: [
        step(t, "speedometer.official", { side: "top" }),
        step(t, "speedometer.run", { side: "top" }),
        step(t, "speedometer.stages", { side: "top" }),
      ],
    },
    sla: {
      page: "sla",
      steps: [step(t, "sla.latency"), step(t, "sla.counters", { side: "top" })],
    },
    guide: {
      page: "guide",
      steps: [step(t, "guide.steps"), step(t, "guide.tutorial", { side: "top" })],
    },
  };
}

export const TOUR_PAGES = ["signin", "wallet", "account", "overview", "usage", "keys", "speedometer", "sla", "guide"] as const;
