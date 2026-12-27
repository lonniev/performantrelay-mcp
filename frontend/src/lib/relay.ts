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
  /** The npub that asked for the official race. */
  submitter_pubkey: string;
  submitter_npub: string;
  recorded_at: number;
  /** Where the official race ran from, e.g. "AWS us-east-1 (Virginia)". */
  vantage: string;
}

export interface Leaderboard {
  success: boolean;
  size: number;
  window_days: number;
  /** Where the MCP runs official races from. */
  vantage: string;
  board: BoardEntry[];
  error?: string;
}

/** Public: the top 5 relays by official-race round-trip p50 over the last 30 days. */
export async function getRaceLeaderboard(): Promise<Leaderboard> {
  return refuse(await callTool<Leaderboard>("get_race_leaderboard", {}, { bestEffort: true }), "get_race_leaderboard");
}

/** One ping of an official race, as the MCP measured it. */
export interface OfficialPing {
  n: number;
  write_ms: number | null;
  deliver_ms: number | null;
  ok: boolean;
  message: string;
}

/** One relay's lane of an official race. */
export interface OfficialLane {
  url: string;
  not_started: boolean;
  error: string | null;
  connect_ms: number | null;
  read_ms: number | null;
  warmup: OfficialPing | null;
  pings: OfficialPing[];
}

/** An official race: run by the MCP from its own host, the same for every observer. */
export interface OfficialRace {
  success: boolean;
  race_id: string;
  vantage: string;
  /** ISO 8601, UTC. */
  started_at: string;
  pings: number;
  leader: string | null;
  relays: OfficialLane[];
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
export const OFFICIAL_RACE_TIMEOUT_MS = 90_000;

/** Signed-in: the MCP runs the official race against these 3 relays and records it under the patron's npub. */
export async function runOfficialRace(relays: readonly string[], pings: number): Promise<OfficialRace> {
  return refuse(
    await callTool<OfficialRace>("run_race", { relays: [...relays], pings }, { timeoutMs: OFFICIAL_RACE_TIMEOUT_MS }),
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
