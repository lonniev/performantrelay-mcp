/**
 * A head-to-head race between relays, run from this browser over real
 * WebSockets. Every figure is a round trip the visitor can watch in DevTools:
 *
 *   connect   socket open
 *   read      REQ → EOSE on a fresh subscription
 *   write     EVENT → OK
 *   deliver   EVENT sent → the same event back on our live subscription
 *
 * Probes are kind 24133 (NIP-46) addressed to the signed-in patron: ephemeral,
 * so no relay stores them. PerformantRelay admits them two ways:
 *
 *   - the author is the patron or one of its registered child keys: billed to
 *     the patron, like any other event;
 *   - otherwise, a counterparty reply whose p tag names an active patron (and
 *     is not the author): accepted without billing.
 *
 * So a browser that holds no key of the patron's (signed in by DM through
 * Pricing Studio, on an iPad with no NIP-07 extension) can still race, by
 * signing with a throwaway key made for the race and naming the patron.
 */

import type { EventTemplate, VerifiedEvent } from "nostr-tools";
import { percentile } from "./stats.ts";

export const PROBE_KIND = 24133;
export const PUBLIC_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net"] as const;
export const DEFAULT_PINGS = 5;
export const TIMEOUT_MS = 5000;

export interface Ping {
  n: number;
  writeMs: number | null;
  deliverMs: number | null;
  ok: boolean;
  message: string;
}

export interface RelayRun {
  url: string;
  connectMs: number | null;
  readMs: number | null;
  pings: Ping[];
  error: string | null;
}

export interface RelaySummary {
  url: string;
  connectMs: number | null;
  readMs: number | null;
  writeP50: number | null;
  writeP95: number | null;
  deliverP50: number | null;
  deliverP95: number | null;
  /** Share of pings both accepted and delivered back, 0–100. */
  successPct: number;
}

type SocketLike = Pick<WebSocket, "send" | "close" | "readyState"> & {
  onopen: ((ev: Event) => unknown) | null;
  onmessage: ((ev: MessageEvent) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  onclose: ((ev: CloseEvent) => unknown) | null;
};

export interface RaceDeps {
  socket: (url: string) => SocketLike;
  now: () => number;
  timeoutMs: number;
}

const browserDeps = (): RaceDeps => ({
  socket: (url) => new WebSocket(url) as SocketLike,
  now: () => performance.now(),
  timeoutMs: TIMEOUT_MS,
});

export function probeTemplate(
  pubkeyHex: string,
  n: number,
  createdAt = Math.floor(Date.now() / 1000),
  recipientHex = pubkeyHex,
): EventTemplate {
  return {
    kind: PROBE_KIND,
    created_at: createdAt,
    tags: [["p", recipientHex]],
    content: `performantrelay speedometer ping ${n} ${crypto.randomUUID()}`,
  };
}

interface Arrival {
  msg: unknown[] | null;
  /** Clock reading when the frame arrived, not when it was read. */
  at: number;
}

/** Waits for the first relay frame matching `pick`, or a null frame after the timeout. */
class Inbox {
  private waiters: { pick: (msg: unknown[]) => boolean; done: (a: Arrival) => void }[] = [];

  constructor(private readonly now: () => number) {}

  push(msg: unknown[]): void {
    const i = this.waiters.findIndex((w) => w.pick(msg));
    if (i >= 0) this.waiters.splice(i, 1)[0].done({ msg, at: this.now() });
  }

  next(pick: (msg: unknown[]) => boolean, timeoutMs: number): Promise<Arrival> {
    return new Promise((resolve) => {
      const waiter = {
        pick,
        done: (a: Arrival) => {
          clearTimeout(timer);
          resolve(a);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve({ msg: null, at: this.now() });
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  failAll(): void {
    for (const w of this.waiters.splice(0)) w.done({ msg: null, at: this.now() });
  }
}

export async function raceRelay(
  url: string,
  events: readonly VerifiedEvent[],
  deps: RaceDeps = browserDeps(),
): Promise<RelayRun> {
  const run: RelayRun = { url, connectMs: null, readMs: null, pings: [], error: null };
  const inbox = new Inbox(deps.now);
  const t0 = deps.now();
  let ws: SocketLike;
  try {
    ws = deps.socket(url);
  } catch (e) {
    return { ...run, error: e instanceof Error ? e.message : String(e) };
  }
  const opened = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), deps.timeoutMs);
    ws.onopen = () => { clearTimeout(timer); resolve(true); };
    ws.onerror = () => { clearTimeout(timer); resolve(false); };
  });
  if (!opened) {
    ws.close();
    return { ...run, error: "could not connect" };
  }
  run.connectMs = deps.now() - t0;
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (Array.isArray(msg)) inbox.push(msg);
    } catch {
      /* not a relay frame */
    }
  };
  ws.onclose = () => inbox.failAll();

  const author = events[0]?.pubkey;
  const sub = `speed-${Math.random().toString(36).slice(2, 10)}`;
  const since = Math.min(...events.map((e) => e.created_at)) - 5;
  const readStart = deps.now();
  ws.send(JSON.stringify(["REQ", sub, { kinds: [PROBE_KIND], authors: [author], "#p": [author], since }]));
  const eose = await inbox.next((m) => (m[0] === "EOSE" || m[0] === "CLOSED") && m[1] === sub, deps.timeoutMs);
  if (eose.msg?.[0] === "EOSE") run.readMs = eose.at - readStart;
  else run.error = eose.msg ? `subscription closed: ${String(eose.msg[2] ?? "")}` : "no EOSE";

  for (const [i, event] of events.entries()) {
    const sent = deps.now();
    const okP = inbox.next((m) => m[0] === "OK" && m[1] === event.id, deps.timeoutMs);
    const backP = inbox.next(
      (m) => m[0] === "EVENT" && m[1] === sub && (m[2] as { id?: string } | undefined)?.id === event.id,
      deps.timeoutMs,
    );
    ws.send(JSON.stringify(["EVENT", event]));
    const ok = await okP;
    const accepted = ok.msg?.[2] === true;
    // A refused event is never delivered; don't sit out the timeout for it.
    const back = accepted ? await backP : { msg: null, at: ok.at };
    run.pings.push({
      n: i + 1,
      writeMs: ok.msg ? ok.at - sent : null,
      deliverMs: back.msg ? back.at - sent : null,
      ok: accepted && back.msg !== null,
      message: ok.msg ? String(ok.msg[3] ?? "") : "no OK",
    });
  }
  ws.send(JSON.stringify(["CLOSE", sub]));
  ws.close();
  return run;
}

export function summarize(run: RelayRun): RelaySummary {
  const writes = run.pings.flatMap((p) => (p.writeMs === null ? [] : [p.writeMs]));
  const delivers = run.pings.flatMap((p) => (p.deliverMs === null ? [] : [p.deliverMs]));
  const good = run.pings.filter((p) => p.ok).length;
  return {
    url: run.url,
    connectMs: run.connectMs,
    readMs: run.readMs,
    writeP50: percentile(writes, 50),
    writeP95: percentile(writes, 95),
    deliverP50: percentile(delivers, 50),
    deliverP95: percentile(delivers, 95),
    successPct: run.pings.length ? Math.round((good / run.pings.length) * 100) : 0,
  };
}

/** The relay with the lowest write p50 among those that delivered every ping. */
export function leader(summaries: readonly RelaySummary[]): string | null {
  const clean = summaries.filter((s) => s.successPct === 100 && s.writeP50 !== null);
  if (clean.length === 0) return null;
  return clean.reduce((a, b) => ((b.writeP50 as number) < (a.writeP50 as number) ? b : a)).url;
}

export function isRelayUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return (u.protocol === "wss:" || u.protocol === "ws:") && u.host.length > 0;
  } catch {
    return false;
  }
}
