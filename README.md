# performantrelay-mcp

The Tollbooth DPYC™ operator and console for **PerformantRelay**, a managed,
zero-spam Nostr relay for machine-to-machine protocols at
`wss://performant.tollbooth-dpyc.org`: NIP-47 Nostr Wallet Connect, NIP-46
remote signing, NIP-59 gift wraps / Secure Courier and NIP-90 data vending
machines.

Patrons prepay relay usage in sats. Events signed by the patron's npub, or by a
service key the patron registers, draw that balance down. Gift wraps and replies
`p`-tagged to a funded key arrive unbilled. There is no free probe: a 100-sat
tranche is the trial.

The relay data plane lives in
[lonniev/performant-relay](https://github.com/lonniev/performant-relay). This
operator credits it over NIP-86 management calls authenticated with NIP-98,
signed by the operator's Nostr key. The relay's `OPERATOR_PUBKEY` must be this
operator's hex pubkey.

Standard DPYC tools (balance, purchase credits, Secure Courier, Oracle, pricing,
constraints) come from `register_standard_tools` in the
[tollbooth-dpyc](https://github.com/lonniev/tollbooth-dpyc) wheel.

## Tools

| MCP tool | Category | Role |
|---|---|---|
| `performantrelay_purchase_relay_usage` | write, 100% of `sats` | Spend `sats` credits (100 to 1,000,000) and credit the same sats to the patron on the relay |
| `performantrelay_check_relay_status` | free | Status, remaining sats, estimated events left, events billed, service keys |
| `performantrelay_register_relay_pubkey` | free | Bill a service key to the patron after that key signs a kind-27240 proof naming the patron |
| `performantrelay_unregister_relay_pubkey` | free | Stop billing one of the patron's service keys |
| `performantrelay_revoke_relay_access` | free | Refuse all writes from the patron and its service keys |
| `performantrelay_get_relay_metrics` | public | p50/p95 accept latency, uptime, sockets, counters, price and protocol policy |
| `performantrelay_discover_public_relays` | public | Race-ready public relays for the Speedometer, from NIP-66 relay monitors (nostr.watch, then the verified relays, as fallbacks); cached for 3 hours |
| `performantrelay_get_race_leaderboard` | public | The Speedometer's top 5 relays by round-trip p50 over the last 30 days, best result per relay, from races `performantrelay_run_race` ran |
| `performantrelay_run_race` | free | The one Speedometer race, run from the MCP's host (AWS us-east-1) for the console and agents alike. PerformantRelay always races, first; pass 1 to 5 other `wss://` relays (any that resolve to public addresses) or none for the verified three, and 5, 10 or 20 pings. Connections, subscriptions and one unscored warm-up ping happen before the timed race. Returns every lane's Connect, Read, Write and Delivery timings, and records every race: relays that delivered every ping go on the leaderboard. Not rate-limited |

The purchase debits first. If the relay cannot be reached after three attempts,
the debit is rolled back. Retries reuse one grant id, so a lost reply never
double-credits.

## Service-key proof

The service key signs, with its own key:

```json
{ "kind": 27240, "content": "performantrelay:register",
  "tags": [["p", "<patron hex>"], ["relay", "wss://performant.tollbooth-dpyc.org"]] }
```

The operator checks the signature, the `p` and `relay` tags, and that the event
is under ten minutes old before calling the relay.

## Console

`frontend/` is a React app served on Cloudflare Pages at
https://performantrelay.tollbooth-dpyc.com through a same-origin `/mcp` proxy:
Overview, Usage & funding, Keys, the QoS speedometer (a live race against public
relays from the browser), the live SLA, Credits, Prices, Guide and Profile with
Sessions & Grants.

## Develop

```bash
uv sync --extra dev
uv run ruff check src tests
uv run pytest -q
cd frontend && npm ci && npm run build
```

## Environment

| Variable | Purpose |
|---|---|
| `TOLLBOOTH_NOSTR_OPERATOR_NSEC` | Operator identity; also signs NIP-98 relay management calls |
| `PERFORMANT_RELAY_URL` | Relay, default `wss://performant.tollbooth-dpyc.org` |

<!-- dpyc-family -->
## Part of Tollbooth DPYC™

This service is one of the Tollbooth DPYC™ family of MCP servers.
Browse them all in the [MCP catalog](https://cafe.tollbooth-dpyc.com/collections/mcps).
The [DPYC Oracle](https://dpyc-oracle.fastmcp.app/mcp) lists the live network with its free `list_services` tool.

## License

Apache-2.0
