/** A relay's geo-location, as the NIP-66 monitors behind relay discovery reported it. */

import { languageLocale } from "@tollbooth-dpyc/web";
import type { DiscoveredRelay } from "./relay.ts";

/** The country name in the viewer's language, or the code itself if it cannot be named. */
export function countryName(code: string | null | undefined): string | null {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return null;
  const upper = code.toUpperCase();
  try {
    return new Intl.DisplayNames([languageLocale()], { type: "region" }).of(upper) ?? upper;
  } catch {
    return upper;
  }
}

/** Where discovery placed a relay; null for a relay no monitor placed, such as a custom URL. */
export function relayCountry(url: string, relays: readonly DiscoveredRelay[]): string | null {
  return countryName(relays.find((r) => r.url === url)?.country);
}
