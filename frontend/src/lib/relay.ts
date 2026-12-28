/**
 * PerformantRelay tools, called through @tollbooth-dpyc/web.
 * Short names: the package prefixes `performantrelay_`.
 */

import { callTool, redact } from "@tollbooth-dpyc/web";

export const RELAY_URL = "wss://performant.tollbooth-dpyc.org";
export const MIN_PURCHASE_SATS = 100;
export const MAX_PURCHASE_SATS = 1_000_000;
/** Quick-pick tranches on the Usage page; the first is the trial. */
export const TRANCHES = [100, 1_000, 10_000] as const;

export type AccountState = "not_funded" | "active" | "exhausted" | "revoked" | "expired" | "credited";

export interface RelayAccount {
  success: boolean;
  relay_url: string;
  funded: boolean;
  status: AccountState;
  remaining_sats: number;
  remaining_msats?: number;
  estimated_events_remaining: number | null;
  events_billed: number;
  purchased_sats?: number;
  child_keys: string[];
  expires_at?: number | null;
  updated_at?: number;
  msats_per_event: number;
  next_step?: string;
  error?: string;
}

export interface PurchaseResult extends Partial<RelayAccount> {
  success: boolean;
  sats_purchased: number;
  grant_id: string;
  already_applied: boolean;
  note?: string;
  error?: string;
}

export interface PolicyRow {
  kinds: string;
  protocol: string;
  stored: string;
  retention: string;
}

export interface RelayMetrics {
  success: boolean;
  relay_url: string;
  accept_latency_p50_ms: number | null;
  accept_latency_p95_ms: number | null;
  latency_samples: number;
  uptime_seconds: number | null;
  started_at: number | null;
  active_sockets: number;
  events: { accepted: number; billed: number; inbound_unbilled: number; rejected: number };
  stored_events: number;
  accounts: number;
  msats_per_event: number;
  sats_per_1000_events: number;
  policy: PolicyRow[];
  error?: string;
}

export interface KeyResult {
  success: boolean;
  pubkey: string;
  registered?: boolean;
  unregistered?: boolean;
  error?: string;
}

export interface RevokeResult {
  success: boolean;
  revoked: boolean;
  note: string;
  error?: string;
}

function refuse<T extends { success?: boolean; error?: string }>(answer: T, tool: string): T {
  if (answer.success === false) throw new Error(redact(answer.error ?? `${tool} refused`));
  return answer;
}

export async function checkRelayStatus(): Promise<RelayAccount> {
  return refuse(await callTool<RelayAccount>("check_relay_status"), "check_relay_status");
}

export async function purchaseRelayUsage(sats: number): Promise<PurchaseResult> {
  return refuse(await callTool<PurchaseResult>("purchase_relay_usage", { sats }), "purchase_relay_usage");
}

export async function registerRelayPubkey(pubkey: string, proofEvent: Record<string, unknown>): Promise<KeyResult> {
  return refuse(
    await callTool<KeyResult>("register_relay_pubkey", { pubkey, proof_event: proofEvent }),
    "register_relay_pubkey",
  );
}

export async function unregisterRelayPubkey(pubkey: string): Promise<KeyResult> {
  return refuse(await callTool<KeyResult>("unregister_relay_pubkey", { pubkey }), "unregister_relay_pubkey");
}

export async function revokeRelayAccess(): Promise<RevokeResult> {
  return refuse(await callTool<RevokeResult>("revoke_relay_access"), "revoke_relay_access");
}

/** Public: needs no sign-in, so the SLA strip shows before anyone buys. */
export async function getRelayMetrics(): Promise<RelayMetrics> {
  return refuse(await callTool<RelayMetrics>("get_relay_metrics", {}, { bestEffort: true }), "get_relay_metrics");
}

/** A public relay the Speedometer can race, as relay discovery reports it. */
export interface DiscoveredRelay {
  url: string;
  name: string;
  /** NIP-66 monitors that saw it in the last day; 0 when it came from a fallback list. */
  monitors: number;
  rtt_open_ms: number | null;
  /** ISO 3166-1 alpha-2 country a NIP-66 monitor placed the relay in; null or absent when none did. */
  country?: string | null;
  /** Hosting provider a NIP-66 monitor named (host.isp); null or absent when none did. */
  cloud?: string | null;
  /** One of the Speedometer's verified competitors. */
  verified: boolean;
}

export interface RelayDirectory {
  success: boolean;
  source: "nip66" | "nostr.watch" | "fallback";
  monitors_answered: number;
  discovered: number;
  fetched_at: number;
  relays: DiscoveredRelay[];
  /**
   * Location of every relay a monitor placed, including relays ranked below the
   * picker list's cap. Keyed by normalized wss:// URL.
   */
  locations?: Record<string, { country?: string | null; cloud?: string | null }>;
  error?: string;
}

/** Public: race-ready relays from NIP-66 monitors, cached server-side. */
export async function discoverPublicRelays(): Promise<RelayDirectory> {
  return refuse(await callTool<RelayDirectory>("discover_public_relays", {}, { bestEffort: true }), "discover_public_relays");
}

export interface BoardEntry {
  rank: number;
  relay_url: string;
  p50_ms: number;
  pings: number;
  /** The npub that asked for the race. */
  submitter_pubkey: string;
  submitter_npub: string;
  recorded_at: number;
}

export interface Leaderboard {
  success: boolean;
  size: number;
  window_days: number;
  board: BoardEntry[];
  /** The most recent race, as run_race returned it; null or absent until one is stored. */
  latest_race?: LatestRace | null;
  error?: string;
}

/** A finished race as run_race returned it, without its leaderboard record. */
export interface LatestRace {
  race_id: string;
  /** ISO 8601, UTC. */
  started_at: string;
  pings: number;
  leader: string | null;
  relays: RaceLane[];
}

/** Public: the top 5 relays by round-trip p50 over the last 30 days, from races the MCP ran. */
export async function getRaceLeaderboard(): Promise<Leaderboard> {
  return refuse(await callTool<Leaderboard>("get_race_leaderboard", {}, { bestEffort: true }), "get_race_leaderboard");
}

/** One ping of a race, as the MCP measured it. */
export interface RacePing {
  n: number;
  write_ms: number | null;
  deliver_ms: number | null;
  ok: boolean;
  message: string;
}

/** One relay's lane of a race. */
export interface RaceLane {
  url: string;
  not_started: boolean;
  error: string | null;
  connect_ms: number | null;
  read_ms: number | null;
  warmup: RacePing | null;
  pings: RacePing[];
}

/** A race: run by the MCP from its own host, the same for every observer, and always recorded. */
export interface RaceResult {
  success: boolean;
  race_id: string;
  /** ISO 8601, UTC. */
  started_at: string;
  pings: number;
  leader: string | null;
  relays: RaceLane[];
  leaderboard: {
    size: number;
    window_days: number;
    recorded: boolean;
    reason: string | null;
    /** Each recorded relay's rank on the board now, or null when it did not make the top 5. */
    ranked: Record<string, number | null>;
    board: BoardEntry[] | null;
  };
  error?: string;
}

/** A race never runs longer than about 40 s on the MCP; this leaves room for the round trip. */
export const RACE_TIMEOUT_MS = 90_000;

/** Signed-in: the MCP races PerformantRelay against the chosen relays and records it under the patron's npub. */
export async function runRace(relays: readonly string[], pings: number): Promise<RaceResult> {
  return refuse(
    await callTool<RaceResult>("run_race", { relays: [...relays], pings }, { timeoutMs: RACE_TIMEOUT_MS }),
    "run_race",
  );
}

/** Whole purchase amounts the tool accepts. */
export function validPurchase(sats: number): boolean {
  return Number.isInteger(sats) && sats >= MIN_PURCHASE_SATS && sats <= MAX_PURCHASE_SATS;
}

/** Billed events a purchase buys at the relay's current price. */
export function eventsFor(sats: number, msatsPerEvent: number): number | null {
  return msatsPerEvent > 0 ? Math.floor((sats * 1000) / msatsPerEvent) : null;
}
