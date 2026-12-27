import { describe, expect, it } from "vitest";
import { listedOnNostrWatch, nostrWatchRelayUrl } from "./nostrWatch.ts";
import type { DiscoveredRelay } from "./relay.ts";

describe("nostr.watch relay page URL", () => {
  it("puts the relay host in nostr.watch's /relays/wss/<host>/ pattern", () => {
    expect(nostrWatchRelayUrl("wss://relay.tollbooth-dpyc.org")).toBe("https://nostr.watch/relays/wss/relay.tollbooth-dpyc.org/");
    expect(nostrWatchRelayUrl("wss://performant.tollbooth-dpyc.org")).toBe("https://nostr.watch/relays/wss/performant.tollbooth-dpyc.org/");
  });

  it("normalizes first: lowercase host, no trailing slash, no default port", () => {
    expect(nostrWatchRelayUrl(" wss://Relay.Damus.IO/ ")).toBe("https://nostr.watch/relays/wss/relay.damus.io/");
    expect(nostrWatchRelayUrl("wss://relay.damus.io:443")).toBe("https://nostr.watch/relays/wss/relay.damus.io/");
  });

  it("keeps a non-default port and a path, which nostr.watch lists under the same pattern", () => {
    expect(nostrWatchRelayUrl("wss://bendernostur.duckdns.org:8443")).toBe(
      "https://nostr.watch/relays/wss/bendernostur.duckdns.org:8443/",
    );
    expect(nostrWatchRelayUrl("wss://orionis.social/inbox/")).toBe("https://nostr.watch/relays/wss/orionis.social/inbox/");
    expect(nostrWatchRelayUrl("wss://relay.zeropointmining.net:4443/inbox")).toBe(
      "https://nostr.watch/relays/wss/relay.zeropointmining.net:4443/inbox/",
    );
  });

  it("gives no link for anything that is not a wss:// relay", () => {
    expect(nostrWatchRelayUrl("https://relay.example.com")).toBeNull();
    expect(nostrWatchRelayUrl("")).toBeNull();
  });
});

const relay = (url: string, monitors: number): DiscoveredRelay => ({ url, name: "", monitors, rtt_open_ms: null, verified: false });
const discovered = [
  relay("wss://relay.snort.social", 2),
  relay("wss://offchain.pub", 1),
  relay("wss://fallback.example", 0),
];

describe("whether nostr.watch is likely to list a relay", () => {
  it("counts a discovered relay seen by at least one monitor as listed", () => {
    expect(listedOnNostrWatch("wss://relay.snort.social", discovered, null)).toBe(true);
    expect(listedOnNostrWatch("wss://offchain.pub", discovered, null)).toBe(true);
  });

  it("counts PerformantRelay itself as unlisted, even if discovery reports it", () => {
    expect(listedOnNostrWatch("wss://performant.tollbooth-dpyc.org", discovered, null)).toBe(false);
    expect(listedOnNostrWatch("wss://performant.tollbooth-dpyc.org", [...discovered, relay("wss://performant.tollbooth-dpyc.org", 3)], null)).toBe(false);
  });

  it("counts the viewer's own relay as unlisted", () => {
    expect(listedOnNostrWatch("wss://mine.example", discovered, "wss://mine.example")).toBe(false);
    // Another viewer's relay on the board is judged by discovery alone.
    expect(listedOnNostrWatch("wss://relay.snort.social", discovered, "wss://mine.example")).toBe(true);
  });

  it("counts a relay missing from discovery, or with no monitor behind it, as unlisted", () => {
    expect(listedOnNostrWatch("wss://unknown.example", discovered, null)).toBe(false);
    expect(listedOnNostrWatch("wss://fallback.example", discovered, null)).toBe(false);
  });
});
