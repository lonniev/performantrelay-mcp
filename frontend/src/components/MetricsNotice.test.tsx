import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { registerPerformantRelay } from "../i18n/index.ts";
import type { RelayMetrics } from "../lib/relay.ts";
import MetricsNotice from "./MetricsNotice.tsx";

await registerPerformantRelay();

const base: RelayMetrics = {
  success: true,
  relay_url: "wss://performant.tollbooth-dpyc.org",
  accept_latency_p50_ms: 12,
  accept_latency_p95_ms: 30,
  latency_samples: 40,
  uptime_seconds: 100,
  started_at: 1,
  active_sockets: 1,
  events: { accepted: 5, billed: 0, inbound_unbilled: 5, rejected: 0 },
  stored_events: 0,
  accounts: 1,
  msats_per_event: 10,
  sats_per_1000_events: 10,
  policy: [],
};

describe("MetricsNotice", () => {
  it("explains an unreachable metrics call", () => {
    render(<MetricsNotice metrics={null} error="boom" />);
    expect(screen.getByTestId("metrics-unreachable")).toHaveTextContent("could not be loaded");
  });

  it("explains a wake window with no latency samples yet", () => {
    render(<MetricsNotice metrics={{ ...base, latency_samples: 0, accept_latency_p50_ms: null }} error={null} />);
    expect(screen.getByTestId("metrics-pending")).toHaveTextContent("current wake window");
  });

  it("says nothing once latency is measured", () => {
    const { container } = render(<MetricsNotice metrics={base} error={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
