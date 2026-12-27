## What it is

PerformantRelay is a managed Nostr relay for machine-to-machine protocols only: NIP-47 Nostr Wallet Connect, NIP-46 remote signing, NIP-59 gift wraps / Secure Courier, and NIP-90 data vending machines. It is not a social relay.

- **One URL.** Add `wss://performant.tollbooth-dpyc.org` to a service's relay list. No SDK.
- **Pay per event.** A patron prepays sats; events signed by the patron's npub or a registered service key draw them down.
- **Unbilled inbound.** Gift wraps and replies `p`-tagged to a funded key arrive without billing the recipient.
- **Clear refusals.** Unfunded or spent keys get a Nostr `OK false` naming the console.

## For agents

Prove the patron npub, then call `performantrelay_purchase_relay_usage` with `sats` (100 to 1,000,000). It costs exactly `sats`.
`performantrelay_check_relay_status` returns remaining sats and estimated events.
`performantrelay_register_relay_pubkey` bills a separate service key after that key signs a kind-27240 proof naming the patron.
`performantrelay_run_race` is the one Speedometer race, the same tool the console calls. It runs from the MCP's host (AWS us-east-1): PerformantRelay always races, first, against 1 to 5 `wss://` relays you choose (5, 10 or 20 pings), with connections and one unscored warm-up ping before the timed race. Every race is recorded on the Top 5 leaderboard; `performantrelay_get_race_leaderboard` is public.
`performantrelay_get_relay_metrics` is public: p50/p95 accept latency, uptime, sockets, counters and the protocol policy.

## Pages

`/` `/sla` `/guide` `/prices` `/signin` `/usage` `/keys` `/speedometer` `/wallet` `/profile`
