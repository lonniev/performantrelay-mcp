/** PerformantRelay's decoration on the shared wallet: a signal ladder, from a spark to a constellation. */

import { Antenna, Orbit, Radio, RadioTower, Sparkles, type LucideIcon } from "lucide-react";
import type { DecorateTile, DecorateTranche } from "@tollbooth-dpyc/web/react";
import { tr } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/en.ts";

const LOOKS: Record<number, { name: MessageKey; Mark: LucideIcon }> = {
  100: { name: "tiles.spark", Mark: Sparkles },
  500: { name: "tiles.ping", Mark: Radio },
  1_000: { name: "tiles.beacon", Mark: Antenna },
  5_000: { name: "tiles.relay", Mark: RadioTower },
  25_000: { name: "tiles.constellation", Mark: Orbit },
};

/** The Lightning top-up tiles: a name and a small glyph above each preset amount. */
export const decorateTile: DecorateTile = (sats) => {
  const look = LOOKS[sats];
  return look && { name: tr(look.name), mark: <look.Mark size={18} strokeWidth={1.75} aria-hidden /> };
};

/** Active credit tranches bought at a preset amount carry the same name; custom amounts stay plain. */
export const decorateTranche: DecorateTranche = (tranche) => {
  const look = LOOKS[tranche.amount_sats];
  return look && { name: tr(look.name), mark: <look.Mark size={16} strokeWidth={1.75} aria-hidden /> };
};
