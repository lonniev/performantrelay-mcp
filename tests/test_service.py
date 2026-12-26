"""Control-plane logic against the in-process relay."""

from __future__ import annotations

import pytest

from performantrelay_mcp import service
from performantrelay_mcp.errors import RelayRefused, RelayUnavailable, RelayUsageError
from tests.helpers import RELAY_URL, new_key, npub_of, sign_proof


async def test_purchase_credits_the_callers_own_npub(client, relay, patron):
    out = await service.purchase_relay_usage(client, npub=npub_of(patron), sats=1000)
    hex_ = patron.public_key.hex()
    assert out["success"] is True
    assert out["sats_purchased"] == 1000
    assert out["grant_id"].startswith("pr-")
    assert out["already_applied"] is False
    assert relay.grants[out["grant_id"]] == (hex_, 1000)
    assert out["remaining_sats"] == 1000
    assert out["estimated_events_remaining"] == 100_000
    assert out["status"] == "active"
    assert out["relay_url"] == RELAY_URL


async def test_a_repeated_grant_id_credits_once(client, relay, patron):
    npub = npub_of(patron)
    await service.purchase_relay_usage(client, npub=npub, sats=500, grant_id="pr-fixed")
    again = await service.purchase_relay_usage(client, npub=npub, sats=500, grant_id="pr-fixed")
    assert again["already_applied"] is True
    assert relay.accounts[patron.public_key.hex()]["balance_msats"] == 500_000


async def test_a_lost_response_is_retried_without_double_credit(client, relay, patron):
    relay.faults["credit_account"] = ["drop_after"]
    out = await service.purchase_relay_usage(client, npub=npub_of(patron), sats=100)
    assert out["already_applied"] is True
    assert relay.accounts[patron.public_key.hex()]["balance_msats"] == 100_000
    assert [m for m, _ in relay.calls].count("credit_account") == 2


async def test_an_unreachable_relay_raises_so_the_debit_is_refunded(client, relay, patron):
    relay.faults["credit_account"] = ["drop_before"] * 3
    with pytest.raises(RelayUnavailable):
        await service.purchase_relay_usage(client, npub=npub_of(patron), sats=100)
    assert relay.accounts == {}


async def test_a_failed_status_read_after_credit_still_succeeds(client, relay, patron):
    relay.faults["account_status"] = [500, 500, 500]
    out = await service.purchase_relay_usage(client, npub=npub_of(patron), sats=100)
    assert out["success"] is True
    assert out["status"] == "credited"
    assert relay.accounts[patron.public_key.hex()]["balance_msats"] == 100_000


@pytest.mark.parametrize("sats", [0, 99, 1_000_001, -5, True, 10.5])
async def test_purchase_amount_is_bounded(client, relay, patron, sats):
    with pytest.raises(RelayUsageError):
        await service.purchase_relay_usage(client, npub=npub_of(patron), sats=sats)
    assert relay.calls == []


async def test_purchase_needs_a_real_npub(client):
    with pytest.raises(RelayUsageError, match="npub"):
        await service.purchase_relay_usage(client, npub="", sats=100)


async def test_status_of_an_unfunded_npub_points_at_the_trial(client, patron):
    out = await service.check_relay_status(client, npub=npub_of(patron))
    assert out["funded"] is False
    assert out["status"] == "not_funded"
    assert "sats=100" in out["next_step"]


async def test_status_subtracts_unflushed_usage(client, relay, patron):
    npub = npub_of(patron)
    await service.purchase_relay_usage(client, npub=npub, sats=100)
    relay.accounts[patron.public_key.hex()]["events_billed"] = 40
    relay.pending[patron.public_key.hex()] = 2_000
    out = await service.check_relay_status(client, npub=npub)
    assert out["remaining_msats"] == 100_000 - 20_000
    assert out["remaining_sats"] == 80
    assert out["estimated_events_remaining"] == 8_000
    assert out["events_billed"] == 2_040
    assert out["purchased_sats"] == 100


async def test_status_reports_exhausted_and_revoked(client, relay, patron):
    npub = npub_of(patron)
    await service.purchase_relay_usage(client, npub=npub, sats=100)
    relay.pending[patron.public_key.hex()] = 10_000
    assert (await service.check_relay_status(client, npub=npub))["status"] == "exhausted"
    await service.revoke_relay_access(client, npub=npub)
    assert (await service.check_relay_status(client, npub=npub))["status"] == "revoked"


async def test_register_and_unregister_a_child_key(client, relay, patron):
    npub = npub_of(patron)
    await service.purchase_relay_usage(client, npub=npub, sats=100)
    child = new_key()
    proof = sign_proof(child, patron.public_key.hex())
    out = await service.register_relay_pubkey(client, npub=npub, pubkey=npub_of(child), proof_event=proof)
    assert out["registered"] is True
    assert relay.children[child.public_key.hex()] == patron.public_key.hex()
    status = await service.check_relay_status(client, npub=npub)
    assert status["child_keys"] == [child.public_key.hex()]
    gone = await service.unregister_relay_pubkey(client, npub=npub, pubkey=child.public_key.hex())
    assert gone["unregistered"] is True
    assert relay.children == {}


async def test_register_refuses_a_bad_proof_before_calling_the_relay(client, relay, patron):
    child = new_key()
    proof = sign_proof(new_key(), patron.public_key.hex())
    with pytest.raises(RelayUsageError, match="different key"):
        await service.register_relay_pubkey(client, npub=npub_of(patron), pubkey=npub_of(child), proof_event=proof)
    assert [m for m, _ in relay.calls] == []


async def test_register_refuses_the_patrons_own_key(client, patron):
    proof = sign_proof(patron, patron.public_key.hex())
    with pytest.raises(RelayUsageError, match="own npub"):
        await service.register_relay_pubkey(client, npub=npub_of(patron), pubkey=npub_of(patron), proof_event=proof)


async def test_register_without_an_account_surfaces_the_relay_refusal(client, patron):
    child = new_key()
    with pytest.raises(RelayRefused, match="patron account not found"):
        await service.register_relay_pubkey(
            client, npub=npub_of(patron), pubkey=npub_of(child),
            proof_event=sign_proof(child, patron.public_key.hex()),
        )


async def test_unregister_refuses_someone_elses_key(client, relay, patron):
    owner = new_key()
    await service.purchase_relay_usage(client, npub=npub_of(owner), sats=100)
    child = new_key()
    await service.register_relay_pubkey(
        client, npub=npub_of(owner), pubkey=npub_of(child),
        proof_event=sign_proof(child, owner.public_key.hex()),
    )
    with pytest.raises(RelayUsageError, match="not registered to your account"):
        await service.unregister_relay_pubkey(client, npub=npub_of(patron), pubkey=npub_of(child))
    assert child.public_key.hex() in relay.children


async def test_status_refuses_a_npub_that_is_another_patrons_child(client, patron):
    owner, child = new_key(), patron
    await service.purchase_relay_usage(client, npub=npub_of(owner), sats=100)
    await service.register_relay_pubkey(
        client, npub=npub_of(owner), pubkey=npub_of(child),
        proof_event=sign_proof(child, owner.public_key.hex()),
    )
    with pytest.raises(RelayUsageError, match="another patron"):
        await service.check_relay_status(client, npub=npub_of(child))


async def test_revoke_without_an_account_says_so(client, patron):
    out = await service.revoke_relay_access(client, npub=npub_of(patron))
    assert out["revoked"] is False


async def test_metrics_flatten_latency_counters_and_policy(client):
    out = await service.get_relay_metrics(client)
    assert out["accept_latency_p50_ms"] == 3.4
    assert out["accept_latency_p95_ms"] == 11.2
    assert out["latency_samples"] == 120
    assert out["active_sockets"] == 4
    assert out["events"] == {"accepted": 900, "billed": 700, "inbound_unbilled": 150, "rejected": 50}
    assert out["sats_per_1000_events"] == 10
    assert {row["kinds"] for row in out["policy"]} >= {"1059", "24133", "5000–7000"}


@pytest.mark.parametrize("value", ["", "npub1bogus", "zz" * 32, "ab" * 31])
def test_key_hex_rejects_bad_keys(value):
    with pytest.raises(RelayUsageError):
        service.key_hex(value)


def test_key_hex_accepts_npub_and_hex():
    key = new_key()
    assert service.key_hex(npub_of(key)) == key.public_key.hex()
    assert service.key_hex(key.public_key.hex().upper()) == key.public_key.hex()
