/**
 * Links to nostr.watch, the public relay monitor whose NIP-66 liveness data
 * powers relay discovery, and whether a relay is likely to have a page there.
 */

import { normalizeRelayUrl } from "./competitors.ts";
import { RELAY_URL, type DiscoveredRelay } from "./relay.ts";

export const NOSTR_WATCH_URL = "https://nostr.watch/";

/**
 * The relay's page on nostr.watch: https://nostr.watch/relays/wss/<host>[:port][/<path>]/.
 * nostr.watch keeps non-default ports and paths in that pattern, which is the
 * canonical form normalizeRelayUrl already produces. Null when the URL is not a wss:// relay.
 */
export function nostrWatchRelayUrl(url: string): string | null {
  const normalized = normalizeRelayUrl(url);
  return normalized === null ? null : `https://nostr.watch/relays/wss/${normalized.slice("wss://".length)}/`;
}

/**
 * Whether nostr.watch is likely to list the relay. PerformantRelay is brand new
 * and not listed yet, the viewer's own relay is unknown to the monitors, and a
 * relay missing from discovery, or with no monitor behind it (a fallback list),
 * has no monitor evidence. Unlisted relays still link; their icon is only dimmed.
 */
export function listedOnNostrWatch(
  url: string,
  discovered: readonly DiscoveredRelay[],
  custom: string | null,
): boolean {
  if (url === RELAY_URL || url === custom) return false;
  const found = discovered.find((r) => r.url === url);
  return found !== undefined && found.monitors > 0;
}
