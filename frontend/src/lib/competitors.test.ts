import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PICKS,
  loadPicks,
  normalizeRelayUrl,
  PICKS_KEY,
  removePick,
  savePicks,
  setCustom,
  togglePick,
  validPicks,
  type Picks,
} from "./competitors.ts";

const listed = new Set(["wss://relay.snort.social", "wss://offchain.pub", "wss://relay.primal.net", "wss://listed.example"]);
const two: Picks = { relays: ["wss://relay.snort.social", "wss://offchain.pub"], custom: null };

beforeEach(() => localStorage.clear());

describe("relay URL normalization", () => {
  it("keeps only wss:// relays, in the leaderboard's canonical form", () => {
    expect(normalizeRelayUrl(" wss://Relay.Example.com/ ")).toBe("wss://relay.example.com");
    expect(normalizeRelayUrl("wss://relay.example.com:443/inbox/")).toBe("wss://relay.example.com/inbox");
    expect(normalizeRelayUrl("wss://relay.example.com:7777")).toBe("wss://relay.example.com:7777");
    for (const bad of ["ws://relay.example.com", "https://relay.example.com", "relay.example.com", "wss://u:p@relay.example.com",
      "wss://relay.example.com/?a=1", "wss://abc.onion", "", `wss://${"a".repeat(210)}.com`]) {
      expect(normalizeRelayUrl(bad), bad).toBeNull();
    }
  });
});

describe("picking three", () => {
  it("adds and removes listed relays, refusing a fourth", () => {
    const three = togglePick(two, "wss://relay.primal.net");
    expect(three.relays).toHaveLength(3);
    expect(togglePick(three, "wss://listed.example")).toBe(three);
    expect(togglePick(three, "wss://offchain.pub").relays).toEqual(["wss://relay.snort.social", "wss://relay.primal.net"]);
  });

  it("takes at most one of the viewer's own relays, replacing an earlier one", () => {
    const mine = setCustom(two, "wss://Mine.Example/", listed) as Picks;
    expect(mine).toEqual({ relays: [...two.relays, "wss://mine.example"], custom: "wss://mine.example" });
    const other = setCustom(mine, "wss://other.example", listed) as Picks;
    expect(other).toEqual({ relays: [...two.relays, "wss://other.example"], custom: "wss://other.example" });
    expect(removePick(other, "wss://other.example")).toEqual(two);
  });

  it("refuses a bad URL, PerformantRelay itself, a duplicate, or a fourth relay", () => {
    expect(setCustom(two, "https://relay.example", listed)).toEqual({ refused: "invalid" });
    expect(setCustom(two, "wss://performant.tollbooth-dpyc.org/", listed)).toEqual({ refused: "subject" });
    expect(setCustom(two, "wss://offchain.pub/", listed)).toEqual({ refused: "duplicate" });
    expect(setCustom(DEFAULT_PICKS, "wss://mine.example", listed)).toEqual({ refused: "full" });
  });

  it("picks a typed URL that is already listed as listed, keeping the viewer's own entry", () => {
    const mine = setCustom({ relays: ["wss://offchain.pub"], custom: null }, "wss://mine.example", listed) as Picks;
    expect(setCustom(mine, "wss://listed.example", listed)).toEqual({
      relays: ["wss://offchain.pub", "wss://mine.example", "wss://listed.example"],
      custom: "wss://mine.example",
    });
  });
});

describe("persistence", () => {
  it("keeps the picks in this browser across a refresh", () => {
    expect(loadPicks()).toEqual(DEFAULT_PICKS);
    const mine = setCustom(two, "wss://mine.example", listed) as Picks;
    savePicks(mine);
    expect(loadPicks()).toEqual(mine);
  });

  it("ignores stored picks that are no longer a valid set", () => {
    for (const bad of [
      "not json",
      JSON.stringify({ relays: ["wss://a.example", "wss://b.example", "wss://c.example", "wss://d.example"], custom: null }),
      JSON.stringify({ relays: ["wss://a.example", "wss://a.example/"], custom: null }),
      JSON.stringify({ relays: ["wss://performant.tollbooth-dpyc.org"], custom: null }),
      JSON.stringify({ relays: ["ws://a.example"], custom: null }),
      JSON.stringify({ relays: ["wss://a.example"], custom: "wss://b.example" }),
    ]) {
      localStorage.setItem(PICKS_KEY, bad);
      expect(loadPicks(), bad).toEqual(DEFAULT_PICKS);
    }
    expect(validPicks({ relays: ["wss://A.example/"], custom: "wss://a.example" })).toEqual({
      relays: ["wss://a.example"],
      custom: "wss://a.example",
    });
  });
});
