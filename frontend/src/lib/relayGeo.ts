/** A relay's cloud and geo-location, as the NIP-66 monitors behind relay discovery reported it. */

import { languageLocale } from "@tollbooth-dpyc/web";
import type { DiscoveredRelay, RelayDirectory } from "./relay.ts";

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

type Place = { country?: string | null; cloud?: string | null };

function placeOf(url: string, relays: readonly DiscoveredRelay[], locations?: RelayDirectory["locations"]): Place | null {
  const located = locations?.[url];
  if (located && (located.country || located.cloud)) return located;
  return relays.find((r) => r.url === url) ?? null;
}

/** Cloud provider and country, whichever the monitors reported. Null when they placed neither. */
export function relayPlace(
  url: string,
  relays: readonly DiscoveredRelay[],
  locations?: RelayDirectory["locations"],
): string | null {
  const place = placeOf(url, relays, locations);
  if (!place) return null;
  const cloud = place.cloud?.trim() || null;
  const country = countryName(place.country);
  if (cloud && country) return cloud + " · " + country;
  return cloud || country;
}

/** Where discovery placed a relay; null for a relay no monitor placed, such as a custom URL. */
export function relayCountry(url: string, relays: readonly DiscoveredRelay[]): string | null {
  return countryName(relays.find((r) => r.url === url)?.country);
}
