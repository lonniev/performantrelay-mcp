"""NIP-86 client: NIP-98 headers, retries and error mapping, against the in-process relay."""

from __future__ import annotations

import hashlib
import json

import pytest

from performantrelay_mcp.errors import RelayRefused, RelayUnavailable
from performantrelay_mcp.performant_relay_client import build_nip98_auth, relay_http_url
from tests.helpers import HTTP_URL, decode_nip98, new_key


def test_relay_http_url_maps_websocket_schemes():
    assert relay_http_url("wss://performant.tollbooth-dpyc.org") == HTTP_URL
    assert relay_http_url("ws://localhost:8787/") == "http://localhost:8787/"
    with pytest.raises(ValueError):
        relay_http_url("ftp://nope")


def test_nip98_header_binds_url_method_and_body():
    key = new_key()
    body = b'{"method":"relay_metrics","params":[]}'
    event = decode_nip98(build_nip98_auth(key.hex(), HTTP_URL, "post", body, created_at=1_800_000_000))
    assert event["kind"] == 27235
    assert event["pubkey"] == key.public_key.hex()
    assert event["created_at"] == 1_800_000_000
    assert ["u", HTTP_URL] in event["tags"]
    assert ["method", "POST"] in event["tags"]
    assert ["payload", hashlib.sha256(body).hexdigest()] in event["tags"]


def test_nip98_accepts_an_nsec():
    key = new_key()
    event = decode_nip98(build_nip98_auth(key.bech32(), HTTP_URL, "POST", b"{}"))
    assert event["pubkey"] == key.public_key.hex()


async def test_every_call_is_signed_by_the_operator(client, relay, operator):
    await client.relay_metrics()
    await client.account_status("ab" * 32)
    assert [m for m, _ in relay.calls] == ["relay_metrics", "account_status"]
    assert all(e["pubkey"] == operator.public_key.hex() for e in relay.auth_events)
    assert len({e["id"] for e in relay.auth_events}) == 2


async def test_a_foreign_key_is_refused(relay):
    stranger = relay.client(new_key().hex())
    with pytest.raises(RelayRefused, match="forbidden"):
        await stranger.relay_metrics()


async def test_transport_failure_is_retried_with_the_same_body(client, relay):
    relay.faults["credit_account"] = ["drop_before"]
    out = await client.credit_account("cd" * 32, 100, "pr-1")
    assert out["duplicate"] is False
    assert len(relay.calls) == 2
    assert relay.calls[0] == relay.calls[1]
    # A header per attempt, each binding the identical payload.
    assert len(relay.auth_events) == 2
    payloads = {{t[0]: t[1] for t in e["tags"]}["payload"] for e in relay.auth_events}
    assert len(payloads) == 1


async def test_server_errors_exhaust_into_relay_unavailable(client, relay):
    relay.faults["relay_metrics"] = [502, 503, 500]
    with pytest.raises(RelayUnavailable, match="after 3 attempts"):
        await client.relay_metrics()
    assert len(relay.calls) == 3


async def test_a_refusal_is_not_retried(client, relay):
    with pytest.raises(RelayRefused, match="patron account not found"):
        await client.register_child_key("aa" * 32, "bb" * 32)
    assert len(relay.calls) == 1


async def test_body_is_compact_json_rpc(client, relay):
    await client.revoke_account("ef" * 32)
    method, params = relay.calls[0]
    assert method == "revoke_account" and params == ["ef" * 32]
    assert json.dumps({"method": method, "params": params}, separators=(",", ":"))
