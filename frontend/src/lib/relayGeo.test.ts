import { describe, expect, it } from "vitest";
import { countryName, relayCountry } from "./relayGeo.ts";
import type { DiscoveredRelay } from "./relay.ts";

const relay = (url: string, country: string | null): DiscoveredRelay => ({
  url,
  name: "",
  monitors: 1,
  rtt_open_ms: null,
  country,
  verified: false,
});

describe("relay geo-location", () => {
  it("names the country a NIP-66 monitor placed the relay in", () => {
    const relays = [relay("wss://offchain.pub", "US"), relay("wss://relay.snort.social", "IE")];
    expect(relayCountry("wss://offchain.pub", relays)).toBe("United States");
    expect(relayCountry("wss://relay.snort.social", relays)).toBe("Ireland");
  });

  it("shows nothing for a relay no monitor placed, such as a custom URL", () => {
    expect(relayCountry("wss://my.example", [relay("wss://offchain.pub", "US")])).toBeNull();
    expect(relayCountry("wss://offchain.pub", [relay("wss://offchain.pub", null)])).toBeNull();
    expect(countryName(undefined)).toBeNull();
    expect(countryName("USA")).toBeNull();
  });
});
