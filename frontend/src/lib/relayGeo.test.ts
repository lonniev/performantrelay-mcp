import { describe, expect, it } from "vitest";
import { countryName, relayCountry, relayPlace } from "./relayGeo.ts";
import type { DiscoveredRelay } from "./relay.ts";

const relay = (url: string, country: string | null, cloud: string | null = null): DiscoveredRelay => ({
  url,
  name: "",
  monitors: 1,
  rtt_open_ms: null,
  country,
  cloud,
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

  it("puts the monitored cloud provider in front of the country", () => {
    const relays = [relay("wss://futarchyhub.com/relay", "US", "Fly.io, Inc.")];
    expect(relayPlace("wss://futarchyhub.com/relay", relays)).toBe("Fly.io, Inc. · United States");
  });

  it("uses the uncapped locations map when the picker list dropped the relay", () => {
    const locations = {
      "wss://bunker.vanderwarker.family": { country: "US", cloud: "Akamai Technologies, Inc." },
    };
    expect(relayPlace("wss://bunker.vanderwarker.family", [], locations)).toBe("Akamai Technologies, Inc. · United States");
    expect(relayPlace("wss://my.example", [], locations)).toBeNull();
  });
});
