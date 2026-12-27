"""PerformantRelay — control and billing plane MCP for wss://performant.tollbooth-dpyc.org.

Standard DPYC tools (check_balance, purchase_credits, Secure Courier, Oracle,
pricing, constraints) come from ``register_standard_tools``. Only the relay
tools are defined here. The relay itself is a separate Cloudflare Worker; this
service reaches it only through NIP-86 management calls.

Run locally:
    python -m performantrelay_mcp.server
"""

from __future__ import annotations

import logging
from typing import Any

from fastmcp import FastMCP
from mcp.types import Icon
from tollbooth.credential_templates import CredentialTemplate, FieldSpec
from tollbooth.credential_validators import validate_btcpay_creds
from tollbooth.params import PatronNpub
from tollbooth.runtime import OperatorRuntime, register_standard_tools
from tollbooth.tool_identity import (
    READS_REMOTE,
    STANDARD_IDENTITIES,
    WRITES_REMOTE,
    ToolIdentity,
)

from performantrelay_mcp import __version__, race, service
from performantrelay_mcp.config import DEFAULT_RELAY_URL, get_settings
from performantrelay_mcp.performant_relay_client import PerformantRelayClient, get_client
from performantrelay_mcp.relay_discovery import RelayDiscovery
from performantrelay_mcp.service import MAX_PURCHASE_SATS, MIN_PURCHASE_SATS

logger = logging.getLogger(__name__)

mcp = FastMCP(
    "performantrelay-mcp",
    version=__version__,
    website_url="https://performantrelay.tollbooth-dpyc.com",
    icons=[Icon(src="https://tollbooth-dpyc.com/dpyc-logo.png", mimeType="image/png")],
    instructions=(
        "PerformantRelay — a managed, zero-spam Nostr protocol bus at "
        "wss://performant.tollbooth-dpyc.org for machine-to-machine protocols: "
        "NIP-47 Nostr Wallet Connect, NIP-46 remote signing, NIP-59 gift wraps / "
        "Secure Courier, and NIP-90 data vending machines. It is not a social relay. "
        "Monetized via Tollbooth DPYC Bitcoin Lightning micropayments.\n\n"
        "## Tools\n"
        "performantrelay_purchase_relay_usage(sats) costs exactly sats and credits the "
        f"caller's npub with sats of relay usage ({MIN_PURCHASE_SATS:,}-sat trial up to "
        f"{MAX_PURCHASE_SATS:,} per call). Call again to top up.\n"
        "performantrelay_check_relay_status reports remaining sats, estimated remaining "
        "billed events, events billed, and registered signing keys.\n"
        "performantrelay_register_relay_pubkey bills a separate app, NWC or bot key to the "
        "caller's account; it needs a kind-27240 proof event signed by that key.\n"
        "performantrelay_unregister_relay_pubkey removes one of those keys.\n"
        "performantrelay_get_relay_metrics is public: p50/p95 accept latency, uptime, "
        "active sockets, event counters, and the protocol-kind policy.\n"
        "performantrelay_revoke_relay_access stops writes from the caller's keys.\n"
        "performantrelay_discover_public_relays is public: race-ready public relays from NIP-66 "
        "monitors, for the Speedometer.\n"
        "performantrelay_run_race(relays, pings) runs the official Speedometer race from this "
        "service's host: PerformantRelay against 3 discovered public relays (default: the verified "
        "three), 5, 10 or 20 pings, a warm start and one unscored warm-up ping. It returns every "
        "lane's Connect/Read/Write/Delivery and records 100%-delivered lanes on the leaderboard "
        "under the caller's proven npub. Free; rate-limited.\n"
        "performantrelay_get_race_leaderboard is public: the top 5 relays by official-race "
        "round-trip p50 over the last 30 days, with the vantage point the races ran from.\n\n"
        "## Using the relay\n"
        "Add wss://performant.tollbooth-dpyc.org to the service's relay list. No SDK is "
        "needed. Events signed by a funded key are billed per event. Gift wraps and "
        "counterparty replies p-tagged to a funded key are delivered unbilled.\n\n"
        "## Pricing\n"
        "Tool prices are set by the operator's pricing model. Use "
        "`performantrelay_check_price` to preview costs and `performantrelay_check_balance` "
        "to see your balance."
    ),
)

# Frozen UUIDs — declared once at tool birth and never changed.
PURCHASE_RELAY_USAGE_UUID = "5c926a23-2dbf-4e56-80b6-a8f98f66d8b1"
REGISTER_RELAY_PUBKEY_UUID = "834a0ad7-1778-49f4-9365-975cec8d7d3c"
UNREGISTER_RELAY_PUBKEY_UUID = "5b09ff39-acbc-4fab-9ca5-c019daf3c063"
CHECK_RELAY_STATUS_UUID = "21735a17-81fe-450f-9c1c-0f34f65be0cc"
GET_RELAY_METRICS_UUID = "3e400bd5-6162-4d08-95f9-9af2a7383490"
REVOKE_RELAY_ACCESS_UUID = "58df321c-b2f7-4836-a29d-c8c0a275392a"
DISCOVER_PUBLIC_RELAYS_UUID = "836733fe-7ccc-4129-a9a9-8b80ea3b7dc7"
GET_RACE_LEADERBOARD_UUID = "107260e3-ad5c-40e2-9700-5c52f79f1a37"
RUN_RACE_UUID = "3a76815e-6b56-4ea1-af6c-3a1a0deb350d"

_DOMAIN_TOOLS = [
    ToolIdentity(
        tool_id=PURCHASE_RELAY_USAGE_UUID,
        capability="purchase_relay_usage",
        category="write",
        title="Purchase relay usage",
        behavior=WRITES_REMOTE,
        intent="Spend sats to credit the caller's npub with the same sats of PerformantRelay usage",
        pricing_hint_type="percent",
        pricing_hint_value=100,
        pricing_hint_param="sats",
        pricing_hint_min=MIN_PURCHASE_SATS,
    ),
    ToolIdentity(
        tool_id=REGISTER_RELAY_PUBKEY_UUID,
        capability="register_relay_pubkey",
        category="free",
        title="Register a relay signing key",
        behavior=WRITES_REMOTE,
        intent="Bill events signed by a separate app, NWC or bot key to the caller's relay account",
    ),
    ToolIdentity(
        tool_id=UNREGISTER_RELAY_PUBKEY_UUID,
        capability="unregister_relay_pubkey",
        category="free",
        title="Unregister a relay signing key",
        behavior=WRITES_REMOTE,
        intent="Stop billing a registered signing key to the caller's relay account",
    ),
    ToolIdentity(
        tool_id=CHECK_RELAY_STATUS_UUID,
        capability="check_relay_status",
        category="free",
        title="Check relay status",
        behavior=READS_REMOTE,
        intent="Remaining relay sats, estimated events, events billed and registered keys",
    ),
    ToolIdentity(
        tool_id=GET_RELAY_METRICS_UUID,
        capability="get_relay_metrics",
        category="free",
        title="Get relay metrics",
        behavior=READS_REMOTE,
        intent="Public p50/p95 accept latency, uptime, sockets, counters and protocol policy",
    ),
    ToolIdentity(
        tool_id=REVOKE_RELAY_ACCESS_UUID,
        capability="revoke_relay_access",
        category="free",
        title="Revoke relay access",
        behavior=WRITES_REMOTE,
        intent="Refuse further writes from the caller's npub and registered keys",
    ),
    ToolIdentity(
        tool_id=DISCOVER_PUBLIC_RELAYS_UUID,
        capability="discover_public_relays",
        category="free",
        title="Discover public relays",
        behavior=READS_REMOTE,
        intent="Public, race-ready Nostr relays from NIP-66 monitors, for the Speedometer",
    ),
    ToolIdentity(
        tool_id=GET_RACE_LEADERBOARD_UUID,
        capability="get_race_leaderboard",
        category="free",
        title="Get the Speedometer leaderboard",
        behavior=READS_REMOTE,
        intent="Public top 5 relays by official-race round-trip p50 over the last 30 days, with the vantage point",
    ),
    ToolIdentity(
        tool_id=RUN_RACE_UUID,
        capability="run_race",
        category="free",
        title="Run the official Speedometer race",
        behavior=WRITES_REMOTE,
        intent="Race PerformantRelay against 3 public relays from this host and record it on the leaderboard",
    ),
]

TOOL_REGISTRY: dict[str, ToolIdentity] = {ti.tool_id: ti for ti in _DOMAIN_TOOLS}

runtime = OperatorRuntime(
    tool_registry={**STANDARD_IDENTITIES, **TOOL_REGISTRY},
    operator_credential_template=CredentialTemplate(
        service="performantrelay-mcp-operator",
        version=1,
        description="Operator credentials for BTCPay Lightning payments",
        fields={
            "btcpay_host": FieldSpec(
                required=True, sensitive=True,
                description="The URL of your BTCPay Server instance (e.g. https://btcpay.example.com).",
            ),
            "btcpay_api_key": FieldSpec(
                required=True, sensitive=True,
                description="Your BTCPay Server API key. Generate one in BTCPay under Account > Manage Account > API Keys.",
            ),
            "btcpay_store_id": FieldSpec(
                required=True, sensitive=True,
                description="Your BTCPay Store ID. Find it in BTCPay under Stores > Settings > General.",
            ),
        },
    ),
    operator_credential_greeting=(
        "Hi — I'm PerformantRelay, a managed Nostr protocol bus. "
        "You (or your AI agent) requested a credential channel."
    ),
    service_name="PerformantRelay",
    credential_validator=validate_btcpay_creds,
    holder_auth_url="https://performantrelay-mcp.fastmcp.app",
)

tool = register_standard_tools(
    mcp,
    "performantrelay",
    runtime,
    service_name="performantrelay-mcp",
    service_version=__version__,
)


def _client() -> PerformantRelayClient:
    return get_client(runtime._get_nsec_hex)


# PerformantRelay is always in the race, so it is never offered as a competitor.
_discovery = RelayDiscovery(exclude=[DEFAULT_RELAY_URL])
# Official races: one limiter for the process, one race engine over real WebSockets.
_race_limiter = race.RaceLimiter()
_race = race.Race()


@tool
@runtime.paid_tool(PURCHASE_RELAY_USAGE_UUID)
async def purchase_relay_usage(sats: int, npub: PatronNpub = "") -> dict[str, Any]:
    """Spend sats to credit your npub with the same sats of PerformantRelay usage.

    Costs exactly ``sats`` from your Tollbooth balance and credits your npub on
    wss://performant.tollbooth-dpyc.org. Call again to top up. If the relay
    does not confirm the credit, the debit is refunded.

    Args:
        sats: Sats to spend, from 100 (a trial tranche) to 1,000,000.
    """
    return await service.purchase_relay_usage(_client(), npub=npub, sats=sats)


@tool
@runtime.paid_tool(REGISTER_RELAY_PUBKEY_UUID)
async def register_relay_pubkey(
    pubkey: str,
    proof_event: dict[str, Any],
    npub: PatronNpub = "",
) -> dict[str, Any]:
    """Bill events signed by a separate app, NWC or bot key to your relay account.

    The key signs a proof event within the last ten minutes:
    kind 27240, content "performantrelay:register", tags
    [["p", <your hex pubkey>], ["relay", "wss://performant.tollbooth-dpyc.org"]].

    Args:
        pubkey: The key to register, as an npub or 64-character hex.
        proof_event: The signed proof event (id, pubkey, created_at, kind, tags, content, sig).
    """
    return await service.register_relay_pubkey(_client(), npub=npub, pubkey=pubkey, proof_event=proof_event)


@tool
@runtime.paid_tool(UNREGISTER_RELAY_PUBKEY_UUID)
async def unregister_relay_pubkey(pubkey: str, npub: PatronNpub = "") -> dict[str, Any]:
    """Stop billing a registered signing key to your relay account.

    Args:
        pubkey: A key registered to your account, as an npub or hex.
    """
    return await service.unregister_relay_pubkey(_client(), npub=npub, pubkey=pubkey)


@tool
@runtime.paid_tool(CHECK_RELAY_STATUS_UUID)
async def check_relay_status(npub: PatronNpub = "") -> dict[str, Any]:
    """Your relay account: remaining sats, estimated events, events billed, registered keys."""
    return await service.check_relay_status(_client(), npub=npub)


@tool
async def get_relay_metrics() -> dict[str, Any]:
    """Public relay SLA: p50/p95 accept latency, uptime, active sockets, counters and protocol policy.

    Needs no npub, so a prospective buyer can read it before purchasing.
    """
    try:
        return await service.get_relay_metrics(_client())
    except ValueError as exc:
        return {"success": False, "error": str(exc)}


@tool
@runtime.paid_tool(REVOKE_RELAY_ACCESS_UUID)
async def revoke_relay_access(npub: PatronNpub = "") -> dict[str, Any]:
    """Refuse further writes from your npub and its registered keys. A later purchase reactivates it."""
    return await service.revoke_relay_access(_client(), npub=npub)


@tool
async def discover_public_relays() -> dict[str, Any]:
    """Public relays the Speedometer can race, discovered from NIP-66 relay monitors.

    Monitors' kind-30166 events from the last day, minus relays that need auth or
    payment or refuse kind 24133; nostr.watch's list when no monitor answers; the
    three verified competitors (always listed first) when both fail. Cached for
    a few hours. Needs no npub.
    """
    return {"success": True, **(await _discovery.relays())}


@tool
async def get_race_leaderboard() -> dict[str, Any]:
    """The Speedometer's top 5 relays by official-race round-trip p50 over the last 30 days.

    One row per relay (its best result). Every row is an official race this
    service ran from its own host (``vantage``, e.g. "AWS us-east-1 (Virginia)"),
    with the npub that asked for it. Needs no npub.
    """
    try:
        return await service.get_race_leaderboard(_client(), vantage=get_settings().race_vantage)
    except ValueError as exc:
        return {"success": False, "error": str(exc)}


@tool
@runtime.paid_tool(RUN_RACE_UUID)
async def run_race(
    relays: list[str] | None = None,
    pings: int = race.DEFAULT_PINGS,
    npub: PatronNpub = "",
) -> dict[str, Any]:
    """Run the official Speedometer race from this service's host and record it.

    PerformantRelay races 3 public relays over real WebSockets, the same warm
    race the console runs in a browser: every relay connects and subscribes
    (REQ to EOSE) before the start, all lanes start together, and each sends
    one unscored warm-up ping, then its scored pings. A relay that cannot get
    ready is marked not started. Each lane reports Connect, Read, Write and
    Delivery (publish to subscriber), and the leader is the lowest Delivery
    p50 among relays that delivered every ping.

    Lanes that delivered every ping go on the leaderboard under your npub,
    with this host as the vantage point. Every observer gets the same race.
    Free. Limits: 6 races an hour per npub, 60 an hour in all, 2 at once.
    A race takes a few seconds and never more than about 40.

    Args:
        relays: Exactly 3 public relay URLs from discover_public_relays, or
            omit for the verified three. PerformantRelay always races.
        pings: Scored pings per relay: 5, 10 or 20.
    """
    listed = [r["url"] for r in (await _discovery.relays())["relays"]]
    return await service.run_race(
        _client(),
        npub=npub,
        relays=relays,
        pings=pings,
        listed=listed,
        limiter=_race_limiter,
        runner=_race,
        operator_privkey=runtime._get_nsec_hex(),
        vantage=get_settings().race_vantage,
    )


def main() -> None:
    """Main entry point for the server."""
    from tollbooth import validate_operator_tools

    missing = validate_operator_tools(mcp, "performantrelay")
    if missing:
        import sys

        print(f"\u26a0 Missing base-catalog tools: {', '.join(missing)}", file=sys.stderr)
    mcp.run()


if __name__ == "__main__":
    main()
