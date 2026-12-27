/**
 * The viewer's three Speedometer competitors: picked from discovered public
 * relays, at most one of them the viewer's own wss:// entry, kept in this
 * browser so a refresh keeps them. PerformantRelay is never a pick; it always races.
 */

import { RELAY_URL } from "./relay.ts";
import { PUBLIC_RELAYS } from "./speedometer.ts";

export const PICK_COUNT = 3;
export const PICKS_KEY = "performantrelay:speedometer:competitors:v1";
const MAX_URL_LENGTH = 200;

export interface Picks {
  /** Up to PICK_COUNT normalized wss:// URLs, in the order picked. */
  relays: string[];
  /** The one pick the viewer typed in, if any; always one of `relays`. */
  custom: string | null;
}

export const DEFAULT_PICKS: Picks = { relays: [...PUBLIC_RELAYS], custom: null };

/**
 * wss:// only, lowercase host, no default port, credentials, query, fragment or
 * trailing slash: the form the relay's leaderboard stores, so one relay is one row.
 */
export function normalizeRelayUrl(value: string): string | null {
  const raw = value.trim();
  if (!raw || raw.length > MAX_URL_LENGTH) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "wss:" || !u.hostname || u.username || u.password || u.search || u.hash) return null;
  if (u.hostname.endsWith(".onion")) return null;
  const port = u.port && u.port !== "443" ? `:${u.port}` : "";
  return `wss://${u.hostname.toLowerCase()}${port}${u.pathname.replace(/\/+$/, "")}`;
}

/** Stored picks, if they are still a valid set; anything else is null. */
export function validPicks(value: unknown): Picks | null {
  if (!value || typeof value !== "object") return null;
  const { relays, custom } = value as { relays?: unknown; custom?: unknown };
  if (!Array.isArray(relays) || relays.length > PICK_COUNT) return null;
  const urls = relays.map((r) => (typeof r === "string" ? normalizeRelayUrl(r) : null));
  if (urls.some((u) => u === null || u === RELAY_URL) || new Set(urls).size !== urls.length) return null;
  if (custom !== null && (typeof custom !== "string" || !urls.includes(custom))) return null;
  return { relays: urls as string[], custom };
}

/** The page's localStorage. It can be absent, or throw when site data is blocked; either reads as "nothing stored". */
const storage = (): Storage | undefined => globalThis.localStorage;

export function loadPicks(): Picks {
  try {
    return validPicks(JSON.parse(storage()?.getItem(PICKS_KEY) || "null")) ?? DEFAULT_PICKS;
  } catch {
    return DEFAULT_PICKS;
  }
}

export function savePicks(picks: Picks): void {
  try {
    storage()?.setItem(PICKS_KEY, JSON.stringify(picks));
  } catch {
    /* blocked site data: the picks last until the page closes */
  }
}

export const removePick = (picks: Picks, url: string): Picks => ({
  relays: picks.relays.filter((u) => u !== url),
  custom: picks.custom === url ? null : picks.custom,
});

/** Pick or unpick a listed relay. A fourth pick is refused: the picks come back unchanged. */
export function togglePick(picks: Picks, url: string): Picks {
  if (picks.relays.includes(url)) return removePick(picks, url);
  if (picks.relays.length >= PICK_COUNT) return picks;
  return { ...picks, relays: [...picks.relays, url] };
}

export type CustomRefusal = "invalid" | "subject" | "duplicate" | "full";

/**
 * The viewer's own relay. It replaces their earlier entry, if any, so there is
 * never more than one. A URL that is already listed is picked as listed.
 */
export function setCustom(picks: Picks, value: string, listed: ReadonlySet<string>): Picks | { refused: CustomRefusal } {
  const url = normalizeRelayUrl(value);
  if (!url) return { refused: "invalid" };
  if (url === RELAY_URL) return { refused: "subject" };
  if (picks.relays.includes(url)) return { refused: "duplicate" };
  if (listed.has(url)) {
    return picks.relays.length >= PICK_COUNT ? { refused: "full" } : { ...picks, relays: [...picks.relays, url] };
  }
  const base = picks.custom ? removePick(picks, picks.custom) : picks;
  if (base.relays.length >= PICK_COUNT) return { refused: "full" };
  return { relays: [...base.relays, url], custom: url };
}
