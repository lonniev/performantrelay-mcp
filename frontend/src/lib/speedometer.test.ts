import { finalizeEvent, generateSecretKey, getPublicKey, type VerifiedEvent } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { isRelayUrl, leader, probeTemplate, PROBE_KIND, raceRelay, summarize, type RaceDeps } from "./speedometer.ts";

/** A relay speaking NIP-01 over a fake socket, on a fake clock. */
class FakeRelaySocket {
  readyState = 1;
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  onclose: ((ev: CloseEvent) => unknown) | null = null;
  sent: unknown[][] = [];
  private subs = new Map<string, unknown>();

  constructor(
    private clock: { t: number },
    private opts: { latency: number; refuse?: string; deliver?: boolean; open?: boolean },
  ) {
    setTimeout(() => (opts.open === false ? this.onerror?.(new Event("error")) : this.onopen?.(new Event("open"))), 0);
  }

  private reply(frame: unknown[]) {
    setTimeout(() => {
      this.clock.t += this.opts.latency;
      this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
    }, 0);
  }

  send(data: string) {
    const msg = JSON.parse(data) as unknown[];
    this.sent.push(msg);
    if (msg[0] === "REQ") {
      this.subs.set(msg[1] as string, msg[2]);
      this.reply(["EOSE", msg[1]]);
    }
    if (msg[0] === "EVENT") {
      const ev = msg[1] as VerifiedEvent;
      if (this.opts.refuse) return this.reply(["OK", ev.id, false, this.opts.refuse]);
      this.reply(["OK", ev.id, true, ""]);
      if (this.opts.deliver !== false) for (const id of this.subs.keys()) this.reply(["EVENT", id, ev]);
    }
  }

  close() {
    this.readyState = 3;
  }
}

function deps(opts: ConstructorParameters<typeof FakeRelaySocket>[1], sockets: FakeRelaySocket[] = []): RaceDeps {
  const clock = { t: 0 };
  return {
    socket: () => {
      const s = new FakeRelaySocket(clock, opts);
      sockets.push(s);
      return s;
    },
    now: () => clock.t,
    timeoutMs: 50,
  };
}

function probes(n: number): VerifiedEvent[] {
  const sk = generateSecretKey();
  const pk = getPublicKey(sk);
  return Array.from({ length: n }, (_, i) => finalizeEvent(probeTemplate(pk, i + 1), sk));
}

describe("speedometer race", () => {
  it("times read, write and delivery for every ping on a healthy relay", async () => {
    const sockets: FakeRelaySocket[] = [];
    const run = await raceRelay("wss://fast.example", probes(3), deps({ latency: 4 }, sockets));
    expect(run.error).toBeNull();
    expect(run.connectMs).toBe(0);
    expect(run.readMs).toBe(4);
    expect(run.pings).toHaveLength(3);
    expect(run.pings.every((p) => p.ok && p.writeMs === 4 && p.deliverMs === 8)).toBe(true);
    const req = sockets[0].sent[0];
    expect(req[0]).toBe("REQ");
    expect(req[2]).toMatchObject({ kinds: [PROBE_KIND] });
    expect(sockets[0].sent.at(-1)?.[0]).toBe("CLOSE");
  });

  it("records a refusal with the relay's own words", async () => {
    const run = await raceRelay(
      "wss://performant.example",
      probes(2),
      deps({ latency: 3, refuse: "blocked: pubkey not funded — purchase relay usage at performantrelay.tollbooth-dpyc.com" }),
    );
    expect(run.pings.every((p) => !p.ok)).toBe(true);
    expect(run.pings[0].message).toMatch(/^blocked: pubkey not funded/);
    expect(summarize(run).successPct).toBe(0);
  });

  it("counts accepted-but-undelivered pings as failures", async () => {
    const run = await raceRelay("wss://lossy.example", probes(2), deps({ latency: 2, deliver: false }));
    expect(run.pings.map((p) => [p.writeMs, p.deliverMs, p.ok])).toEqual([
      [2, null, false],
      [2, null, false],
    ]);
  });

  it("reports a relay it cannot reach", async () => {
    const run = await raceRelay("wss://down.example", probes(1), deps({ latency: 1, open: false }));
    expect(run.error).toBe("could not connect");
    expect(run.pings).toEqual([]);
  });
});

describe("summaries", () => {
  const ping = (n: number, w: number | null, d: number | null, ok = true) => ({ n, writeMs: w, deliverMs: d, ok, message: "" });

  it("computes p50/p95 and success share", () => {
    const s = summarize({
      url: "wss://a",
      connectMs: 10,
      readMs: 5,
      error: null,
      pings: [ping(1, 3, 6), ping(2, 5, 9), ping(3, 4, 7), ping(4, 40, null, false)],
    });
    expect(s.writeP50).toBe(4);
    expect(s.writeP95).toBe(40);
    expect(s.deliverP95).toBe(9);
    expect(s.successPct).toBe(75);
  });

  it("names the fastest relay that delivered everything", () => {
    const base = { connectMs: 1, readMs: 1, writeP95: 1, deliverP50: 1, deliverP95: 1 };
    expect(
      leader([
        { ...base, url: "wss://a", writeP50: 9, successPct: 100 },
        { ...base, url: "wss://b", writeP50: 3, successPct: 80 },
        { ...base, url: "wss://c", writeP50: 5, successPct: 100 },
      ]),
    ).toBe("wss://c");
    expect(leader([])).toBeNull();
  });

  it("accepts only ws and wss relay URLs", () => {
    expect(isRelayUrl("wss://relay.example")).toBe(true);
    expect(isRelayUrl(" ws://localhost:7777 ")).toBe(true);
    expect(isRelayUrl("https://relay.example")).toBe(false);
    expect(isRelayUrl("relay.example")).toBe(false);
  });
});
