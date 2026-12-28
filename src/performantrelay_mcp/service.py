"""PerformantRelay control-plane logic, independent of MCP wiring.

The relay stores balances in msats and meters billed events in batches, so a
status reading subtracts usage that has not been flushed yet.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from datetime import UTC, datetime
from typing import Any

from tollbooth.npub import npub_to_hex

from performantrelay_mcp import race
from performantrelay_mcp.errors import RelayRefused, RelayUnavailable, RelayUsageError
from performantrelay_mcp.key_proof import verify_key_proof
from performantrelay_mcp.performant_relay_client import PerformantRelayClient
from performantrelay_mcp.policy import PROTOCOL_POLICY

MIN_PURCHASE_SATS = 100
MAX_PURCHASE_SATS = 1_000_000
TRIAL_SATS = MIN_PURCHASE_SATS


def _patron_hex(npub: str) -> str:
    try:
        return npub_to_hex(npub)
    except ValueError as exc:
        raise RelayUsageError("a proven patron npub is required") from exc


def key_hex(pubkey: str) -> str:
    """An npub or 64-char hex pubkey as lowercase hex."""
    value = (pubkey or "").strip()
    if value.startswith("npub1"):
        try:
            return npub_to_hex(value)
        except ValueError as exc:
            raise RelayUsageError("pubkey is not a valid npub") from exc
    value = value.lower()
    if len(value) != 64 or any(c not in "0123456789abcdef" for c in value):
        raise RelayUsageError("pubkey must be an npub or a 64-character hex public key")
    return value


def new_grant_id() -> str:
    return f"pr-{uuid.uuid4().hex}"


def _available_msats(status: dict[str, Any], msats_per_event: int) -> int:
    pending = int(status.get("pending_events") or 0) * msats_per_event
    return max(0, int(status.get("balance_msats") or 0) - pending)


def _account_state(status: dict[str, Any], available_msats: int, msats_per_event: int) -> str:
    if status.get("revoked"):
        return "revoked"
    if status.get("expired"):
        return "expired"
    if available_msats < msats_per_event:
        return "exhausted"
    return "active"


def summarize_account(status: dict[str, Any], msats_per_event: int, *, caller_hex: str) -> dict[str, Any]:
    """One patron's relay account, in the figures the console and agents use."""
    if not status.get("found"):
        return {
            "funded": False,
            "status": "not_funded",
            "remaining_sats": 0,
            "estimated_events_remaining": 0,
            "events_billed": 0,
            "child_keys": [],
            "msats_per_event": msats_per_event,
            "next_step": f"purchase_relay_usage(sats={TRIAL_SATS}) funds a trial tranche",
        }
    if status.get("is_child_key") and status.get("patron_pubkey") != caller_hex:
        raise RelayUsageError("this npub is registered as a signing key of another patron's account")
    available = _available_msats(status, msats_per_event)
    return {
        "funded": True,
        "status": _account_state(status, available, msats_per_event),
        "remaining_sats": available // 1000,
        "remaining_msats": available,
        "estimated_events_remaining": available // msats_per_event if msats_per_event > 0 else None,
        "events_billed": int(status.get("events_billed") or 0) + int(status.get("pending_events") or 0),
        "purchased_sats": int(status.get("cap_sats") or 0),
        "child_keys": list(status.get("child_keys") or []),
        "expires_at": status.get("expires_at"),
        "updated_at": status.get("updated_at"),
        "msats_per_event": msats_per_event,
    }


async def _msats_per_event(client: PerformantRelayClient) -> int:
    metrics = await client.relay_metrics()
    return int((metrics or {}).get("msats_per_event") or 0)


async def purchase_relay_usage(
    client: PerformantRelayClient,
    *,
    npub: str,
    sats: int,
    grant_id: str | None = None,
) -> dict[str, Any]:
    """Credit ``sats`` to the caller's relay account under one idempotent grant.

    Raises (so paid_tool refunds the debit) when the amount is out of range or
    the relay refuses or cannot be reached after every retry.
    """
    if isinstance(sats, bool) or not isinstance(sats, int):
        raise RelayUsageError("sats must be a whole number")
    if not MIN_PURCHASE_SATS <= sats <= MAX_PURCHASE_SATS:
        raise RelayUsageError(f"sats must be between {MIN_PURCHASE_SATS:,} and {MAX_PURCHASE_SATS:,}")
    patron = _patron_hex(npub)
    grant = grant_id or new_grant_id()
    credited = await client.credit_account(patron, sats, grant)
    receipt = {
        "success": True,
        "sats_purchased": sats,
        "grant_id": grant,
        "already_applied": bool((credited or {}).get("duplicate")),
        "relay_url": client.relay_url,
    }
    # The credit is final from here on: a failed status read must not raise,
    # or paid_tool would refund sats the relay already credited.
    try:
        status, msats_per_event = await asyncio.gather(client.account_status(patron), _msats_per_event(client))
    except (RelayRefused, RelayUnavailable):
        return {**receipt, "status": "credited", "note": "Credited. Call check_relay_status for the new balance."}
    return {**receipt, **summarize_account(status, msats_per_event, caller_hex=patron)}


async def check_relay_status(client: PerformantRelayClient, *, npub: str) -> dict[str, Any]:
    patron = _patron_hex(npub)
    status, msats_per_event = await asyncio.gather(client.account_status(patron), _msats_per_event(client))
    return {"success": True, "relay_url": client.relay_url, **summarize_account(status, msats_per_event, caller_hex=patron)}


async def register_relay_pubkey(
    client: PerformantRelayClient,
    *,
    npub: str,
    pubkey: str,
    proof_event: dict[str, Any],
    now: int | None = None,
) -> dict[str, Any]:
    patron = _patron_hex(npub)
    child = key_hex(pubkey)
    if child == patron:
        raise RelayUsageError("your own npub is already billed to your account; register a different key")
    verify_key_proof(
        proof_event, child_hex=child, patron_hex=patron, relay_url=client.relay_url,
        now=int(time.time()) if now is None else now,
    )
    await client.register_child_key(child, patron)
    return {"success": True, "registered": True, "pubkey": child, "patron_pubkey": patron}


async def unregister_relay_pubkey(client: PerformantRelayClient, *, npub: str, pubkey: str) -> dict[str, Any]:
    patron = _patron_hex(npub)
    child = key_hex(pubkey)
    status = await client.account_status(child)
    if not (status.get("found") and status.get("is_child_key") and status.get("patron_pubkey") == patron):
        raise RelayUsageError("that key is not registered to your account")
    result = await client.unregister_child_key(child)
    return {"success": True, "unregistered": bool((result or {}).get("unregistered")), "pubkey": child}


async def revoke_relay_access(client: PerformantRelayClient, *, npub: str) -> dict[str, Any]:
    patron = _patron_hex(npub)
    result = await client.revoke_account(patron)
    revoked = bool((result or {}).get("revoked"))
    return {
        "success": True,
        "revoked": revoked,
        "note": (
            "Writes from your keys are now refused. A later purchase_relay_usage reactivates the account."
            if revoked else "No relay account exists for this npub."
        ),
    }


async def get_relay_metrics(client: PerformantRelayClient) -> dict[str, Any]:
    m = await client.relay_metrics() or {}
    latency = m.get("accept_latency") or {}
    events = m.get("events") or {}
    msats_per_event = int(m.get("msats_per_event") or 0)
    return {
        "success": True,
        "relay_url": client.relay_url,
        "accept_latency_p50_ms": latency.get("p50_ms"),
        "accept_latency_p95_ms": latency.get("p95_ms"),
        "latency_samples": int(latency.get("samples") or 0),
        "uptime_seconds": m.get("uptime_seconds"),
        "started_at": m.get("started_at"),
        "active_sockets": int(m.get("active_sockets") or 0),
        "events": {
            "accepted": int(events.get("accepted") or 0),
            "billed": int(events.get("billed") or 0),
            "inbound_unbilled": int(events.get("inbound_unbilled") or 0),
            "rejected": int(events.get("rejected") or 0),
        },
        "stored_events": int(m.get("stored_events") or 0),
        "accounts": int(m.get("accounts") or 0),
        "msats_per_event": msats_per_event,
        "sats_per_1000_events": msats_per_event,
        "policy": list(PROTOCOL_POLICY),
    }


# The Speedometer leaderboard lives on the relay (lonniev/performant-relay leaderboard.ts), which
# checks every result and keeps only the best five relays of the last 30 days. Every row is a
# race this service ran itself (run_race) and submitted with the operator key.
LEADERBOARD_SIZE = 5
LEADERBOARD_WINDOW_DAYS = 30


def _npub(pubkey_hex: str) -> str:
    from pynostr.key import PublicKey  # type: ignore[import-untyped]

    try:
        return PublicKey(bytes.fromhex(pubkey_hex)).bech32()
    except ValueError:
        return ""


def _board(result: dict[str, Any] | None) -> list[dict[str, Any]]:
    rows = (result or {}).get("board") or []
    return [{**row, "submitter_npub": _npub(str(row.get("submitter_pubkey") or ""))} for row in rows]


async def get_race_leaderboard(client: PerformantRelayClient) -> dict[str, Any]:
    top = await client.leaderboard_top()
    latest = top.get("latest_race") if isinstance(top, dict) else None
    return {
        "success": True,
        "size": LEADERBOARD_SIZE,
        "window_days": LEADERBOARD_WINDOW_DAYS,
        "board": _board(top),
        # The most recent race, as run_race returned it; None until one is stored or on a relay without it.
        "latest_race": latest if isinstance(latest, dict) else None,
    }


NOTHING_ELIGIBLE = "no relay delivered every ping, so nothing was recorded"


async def _record(
    client: PerformantRelayClient,
    submitter: str,
    results: list[dict[str, Any]],
    snapshot: dict[str, Any],
) -> dict[str, Any]:
    """Puts a race's eligible results on the leaderboard and keeps the race as the latest; a refusal never spoils the race."""
    try:
        out = await client.leaderboard_submit(submitter, results, snapshot)
    except (RelayRefused, RelayUnavailable) as exc:
        if not results:
            return {"recorded": False, "reason": NOTHING_ELIGIBLE, "ranked": {}, "board": None}
        return {"recorded": False, "reason": str(exc), "ranked": {}, "board": None}
    if not results:
        return {
            "recorded": False,
            "reason": NOTHING_ELIGIBLE,
            "ranked": {},
            "board": None,
        }
    return {"recorded": True, "reason": None, "ranked": dict((out or {}).get("ranked") or {}), "board": _board(out)}


async def run_race(
    client: PerformantRelayClient,
    *,
    npub: str,
    relays: list[str] | None,
    pings: int,
    runner: race.Race,
    operator_privkey: str | None,
    resolve: race.Resolver | None = None,
) -> dict[str, Any]:
    """Run one race from this host and record it on the leaderboard under the caller's npub."""
    submitter = _patron_hex(npub)
    if not operator_privkey:
        raise RelayUnavailable("the operator Nostr key is not configured, so no race can be signed")
    if pings not in race.PING_COUNTS:
        raise RelayUsageError(f"pings must be one of {', '.join(map(str, race.PING_COUNTS))}")
    urls = race.choose_relays(relays)
    await race.require_public(urls, resolve)
    events, warmup = race.sign_probes(operator_privkey, pings)
    started_at = datetime.now(UTC)
    lanes = await runner.run(urls, events, warmup)
    result: dict[str, Any] = {
        "success": True,
        "race_id": uuid.uuid4().hex,
        "started_at": started_at.isoformat(timespec="seconds"),
        "pings": pings,
        "leader": race.leader(lanes, pings),
        "relays": [race.lane_dict(lane) for lane in lanes],
    }
    # The console shows this race on load, so it is kept whole, in the shape the console already reads.
    snapshot = {k: result[k] for k in ("race_id", "started_at", "pings", "leader", "relays")}
    record = await _record(client, submitter, race.eligible_results(lanes, pings), snapshot)
    return {**result, "leaderboard": {"size": LEADERBOARD_SIZE, "window_days": LEADERBOARD_WINDOW_DAYS, **record}}
