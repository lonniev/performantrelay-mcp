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

/** Whole purchase amounts the tool accepts. */
export function validPurchase(sats: number): boolean {
  return Number.isInteger(sats) && sats >= MIN_PURCHASE_SATS && sats <= MAX_PURCHASE_SATS;
}

/** Billed events a purchase buys at the relay's current price. */
export function eventsFor(sats: number, msatsPerEvent: number): number | null {
  return msatsPerEvent > 0 ? Math.floor((sats * 1000) / msatsPerEvent) : null;
}
