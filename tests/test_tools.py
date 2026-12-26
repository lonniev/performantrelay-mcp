"""The MCP tools through Tollbooth's paid_tool gate: 100% pricing, debit, and refund."""

from __future__ import annotations

import json

import pytest
from tollbooth.pricing_model import ToolPrice
from tollbooth.runtime import _build_initial_pricing_model

from performantrelay_mcp import server
from tests.helpers import new_key, npub_of, sign_proof


def _seeded_price(tool_id: str) -> ToolPrice:
    model = json.loads(_build_initial_pricing_model(server.runtime, "performantrelay-mcp"))
    entry = next(t for t in model["tools"] if t["tool_id"] == tool_id)
    return ToolPrice.from_dict(entry)


def test_purchase_is_seeded_at_100_percent_of_sats_with_a_trial_floor():
    price = _seeded_price(server.PURCHASE_RELAY_USAGE_UUID)
    assert price.price_type == "percent"
    assert price.price_sats == 100
    assert price.price_formula == "sats"
    assert price.min_cost == 100
    assert price.priced is True
    pricing = price.to_tool_pricing()
    assert pricing.compute(sats=100) == 100
    assert pricing.compute(sats=1000) == 1000
    assert pricing.compute(sats=12_345) == 12_345


@pytest.mark.parametrize("uuid", [
    server.REGISTER_RELAY_PUBKEY_UUID, server.UNREGISTER_RELAY_PUBKEY_UUID,
    server.CHECK_RELAY_STATUS_UUID, server.GET_RELAY_METRICS_UUID, server.REVOKE_RELAY_ACCESS_UUID,
])
def test_account_tools_are_free(uuid):
    assert server.TOOL_REGISTRY[uuid].category == "free"


@pytest.fixture
def ledger(monkeypatch):
    """Stand in for the Tollbooth ledger: charge the seeded price, record refunds."""
    book = {"debits": [], "refunds": []}

    async def debit_or_deny(tool_id, npub, tool_kwargs=None):
        cost = 0
        if server.TOOL_REGISTRY[tool_id].category != "free":
            cost = _seeded_price(tool_id).to_tool_pricing().compute(**(tool_kwargs or {}))
        book["debits"].append((tool_id, npub, cost))
        return cost

    async def rollback_debit(tool_id, npub, tool_kwargs=None, charged=None):
        book["refunds"].append((tool_id, npub, charged))

    async def passthrough(result, npub):
        return result

    monkeypatch.setattr(server.runtime, "debit_or_deny", debit_or_deny)
    monkeypatch.setattr(server.runtime, "rollback_debit", rollback_debit)
    monkeypatch.setattr(server.runtime, "inject_low_balance_warning", passthrough)
    monkeypatch.setattr(server.runtime, "fire_and_forget_demand_increment", lambda *_: None)
    monkeypatch.setattr(server.runtime, "fire_and_forget_supply_increment", lambda *_: None)
    return book


async def test_purchase_charges_exactly_sats_and_credits_the_relay(ledger, installed_client, relay, patron):
    npub = npub_of(patron)
    out = await server.purchase_relay_usage(sats=2_500, npub=npub)
    assert out["success"] is True
    assert ledger["debits"] == [(server.PURCHASE_RELAY_USAGE_UUID, npub, 2_500)]
    assert ledger["refunds"] == []
    assert relay.accounts[patron.public_key.hex()]["balance_msats"] == 2_500_000


async def test_relay_outage_refunds_the_debit(ledger, installed_client, relay, patron):
    relay.faults["credit_account"] = ["drop_before"] * 3
    npub = npub_of(patron)
    out = await server.purchase_relay_usage(sats=1_000, npub=npub)
    assert out["success"] is False
    assert "PerformantRelay did not answer credit_account" in out["error"]
    assert ledger["refunds"] == [(server.PURCHASE_RELAY_USAGE_UUID, npub, 1_000)]
    assert relay.accounts == {}


async def test_an_out_of_range_purchase_is_refunded_with_its_reason(ledger, installed_client, patron):
    out = await server.purchase_relay_usage(sats=5_000_000, npub=npub_of(patron))
    assert out["success"] is False
    assert "between 100 and 1,000,000" in out["error"]
    assert len(ledger["refunds"]) == 1


async def test_a_denied_debit_never_reaches_the_relay(monkeypatch, installed_client, relay, patron):
    async def deny(tool_id, npub, tool_kwargs=None):
        return {"success": False, "error": "insufficient balance"}

    monkeypatch.setattr(server.runtime, "debit_or_deny", deny)
    out = await server.purchase_relay_usage(sats=100, npub=npub_of(patron))
    assert out == {"success": False, "error": "insufficient balance"}
    assert relay.calls == []


async def test_key_tools_round_trip_through_the_gate(ledger, installed_client, relay, patron):
    npub = npub_of(patron)
    await server.purchase_relay_usage(sats=100, npub=npub)
    child = new_key()
    reg = await server.register_relay_pubkey(
        pubkey=npub_of(child), proof_event=sign_proof(child, patron.public_key.hex()), npub=npub,
    )
    assert reg["registered"] is True
    status = await server.check_relay_status(npub=npub)
    assert status["child_keys"] == [child.public_key.hex()]
    unreg = await server.unregister_relay_pubkey(pubkey=npub_of(child), npub=npub)
    assert unreg["unregistered"] is True
    revoked = await server.revoke_relay_access(npub=npub)
    assert revoked["revoked"] is True
    assert all(cost == 0 for tool_id, _, cost in ledger["debits"] if tool_id != server.PURCHASE_RELAY_USAGE_UUID)


async def test_a_tampered_proof_is_refused_through_the_gate(ledger, installed_client, relay, patron):
    npub = npub_of(patron)
    await server.purchase_relay_usage(sats=100, npub=npub)
    child = new_key()
    proof = sign_proof(child, patron.public_key.hex())
    proof["content"] = "performantrelay:register-everything"
    out = await server.register_relay_pubkey(pubkey=npub_of(child), proof_event=proof, npub=npub)
    assert out["success"] is False
    assert "kind 27240" in out["error"]
    assert relay.children == {}


async def test_metrics_need_no_npub(installed_client):
    out = await server.get_relay_metrics()
    assert out["success"] is True
    assert out["accept_latency_p95_ms"] == 11.2


async def test_metrics_report_an_outage_plainly(installed_client, relay):
    relay.faults["relay_metrics"] = [503, 503, 503]
    out = await server.get_relay_metrics()
    assert out["success"] is False
    assert "relay_metrics" in out["error"]


async def test_a_missing_operator_key_is_a_plain_refusal(ledger, monkeypatch, patron):
    from performantrelay_mcp.performant_relay_client import configure_client

    configure_client(None)
    monkeypatch.delenv("TOLLBOOTH_NOSTR_OPERATOR_NSEC", raising=False)
    out = await server.purchase_relay_usage(sats=100, npub=npub_of(patron))
    assert out["success"] is False
    assert "operator Nostr key is not configured" in out["error"]
    assert len(ledger["refunds"]) == 1
