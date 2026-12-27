"""The leaderboard and the official race tools: public reads, MCP-run races recorded with the vantage point."""

from __future__ import annotations

import asyncio

import pytest

from performantrelay_mcp import race, server, service
from performantrelay_mcp.config import DEFAULT_RELAY_URL
from performantrelay_mcp.relay_discovery import VERIFIED_RELAYS
from tests.helpers import FakeNetwork, FakeNostrRelay, new_key, npub_of
from tests.test_tools import ledger  # noqa: F401 - the shared paid_tool ledger fixture

VANTAGE = "AWS us-east-1 (Virginia)"
URLS = [DEFAULT_RELAY_URL, *VERIFIED_RELAYS]


def test_race_and_leaderboard_tools_are_free_and_browser_submissions_are_gone():
    for uuid in (server.DISCOVER_PUBLIC_RELAYS_UUID, server.GET_RACE_LEADERBOARD_UUID, server.RUN_RACE_UUID):
        assert server.TOOL_REGISTRY[uuid].category == "free"
    assert not hasattr(server, "SUBMIT_RACE_RESULTS_UUID")
    assert not hasattr(service, "submit_race_results")


async def test_the_race_tools_take_what_an_agent_needs():
    tools = {t.name: t for t in await server.mcp.list_tools()}
    assert "performantrelay_submit_race_results" not in tools
    run = tools["performantrelay_run_race"]
    schema = run.parameters if hasattr(run, "parameters") else run.inputSchema
    assert set(schema.get("properties", {})) == {"relays", "pings", "npub"}
    assert "6 races an hour per npub" in (run.description or "")
    board = tools["performantrelay_get_race_leaderboard"]
    schema = board.parameters if hasattr(board, "parameters") else board.inputSchema
    assert schema.get("properties", {}) == {}


async def test_leaderboard_is_public_names_each_requester_and_the_vantage_point(installed_client, relay, patron):
    relay.board = [{"rank": 1, "relay_url": "wss://a.example", "p50_ms": 61.5, "pings": 5,
                    "submitter_pubkey": patron.public_key.hex(), "recorded_at": 1_800_000_000, "vantage": VANTAGE}]
    out = await server.get_race_leaderboard()
    assert out == {
        "success": True, "size": 5, "window_days": 30, "vantage": VANTAGE,
        "board": [{**relay.board[0], "submitter_npub": npub_of(patron)}],
    }


async def test_leaderboard_outage_is_a_clean_refusal(installed_client, relay):
    relay.faults["leaderboard_top"] = ["drop_before"] * 3
    out = await server.get_race_leaderboard()
    assert out["success"] is False
    assert "did not answer leaderboard_top" in out["error"]


def network(**overrides: dict) -> FakeNetwork:
    return FakeNetwork(*(FakeNostrRelay(url, **overrides.get(url, {})) for url in URLS))


async def run(client, patron, operator, net, *, limiter=None, pings=5, relays=None):
    return await service.run_race(
        client, npub=npub_of(patron), relays=relays, pings=pings, listed=[],
        limiter=limiter or race.RaceLimiter(), operator_privkey=operator.hex(), vantage=VANTAGE,
        runner=race.Race(connector=net.connect, clock=asyncio.get_running_loop().time, timeout=0.2, deadline_seconds=5),
    )


async def test_an_official_race_is_run_here_and_recorded_with_the_vantage_point(client, relay, patron, operator):
    net = network(**{VERIFIED_RELAYS[0]: {"drop": True}})
    out = await run(client, patron, operator, net)
    assert out["success"] is True
    assert out["vantage"] == VANTAGE and out["pings"] == 5
    assert out["started_at"].startswith("20") and out["started_at"].endswith("+00:00")
    assert [lane["url"] for lane in out["relays"]] == URLS
    for lane in out["relays"]:
        assert lane["warmup"]["n"] == 0
        assert [p["n"] for p in lane["pings"]] == [1, 2, 3, 4, 5]
        assert set(lane["summary"]) == {"write_p50_ms", "write_p95_ms", "deliver_p50_ms", "deliver_p95_ms", "success_pct"}
    # Every ping is the operator's, so no patron pays for an official race.
    sent = [e for r in net.relays.values() for _, e in r.received]
    assert {e["pubkey"] for e in sent} == {operator.public_key.hex()}
    method, params = relay.calls[-1]
    assert method == "leaderboard_record"
    assert params[0] == patron.public_key.hex() and params[1] == VANTAGE
    assert [r["relay_url"] for r in params[2]] == [u for u in URLS if u != VERIFIED_RELAYS[0]]
    assert all(r["attempted"] == 5 and len(r["deliver_ms"]) == 5 for r in params[2])
    board = out["leaderboard"]
    assert board["recorded"] is True and board["reason"] is None
    assert set(board["ranked"]) == {u for u in URLS if u != VERIFIED_RELAYS[0]}
    assert all(row["vantage"] == VANTAGE and row["submitter_npub"] == npub_of(patron) for row in board["board"])


async def test_a_race_nobody_finished_cleanly_records_nothing(client, relay, patron, operator):
    out = await run(client, patron, operator, network(**{u: {"refuse": True} for u in URLS}))
    assert out["success"] is True and out["leader"] is None
    assert out["leaderboard"] == {"size": 5, "window_days": 30, "recorded": False, "ranked": {}, "board": None,
                                  "reason": "no relay delivered every ping, so nothing was recorded"}
    assert not any(m == "leaderboard_record" for m, _ in relay.calls)


async def test_a_relay_refusing_the_record_never_spoils_the_race(client, relay, patron, operator):
    relay.leaderboard_error = "rate limited: at most 12 official races recorded per hour per npub"
    out = await run(client, patron, operator, network())
    assert out["success"] is True and out["leader"] is not None
    assert out["leaderboard"]["recorded"] is False and "rate limited" in out["leaderboard"]["reason"]


async def test_the_rate_limit_refuses_before_any_socket_opens(client, relay, patron, operator):
    limiter = race.RaceLimiter(per_caller=1)
    net = network()
    assert (await run(client, patron, operator, net, limiter=limiter))["success"] is True
    opened = sum(len(r.sockets) for r in net.relays.values())
    refused = await run(client, patron, operator, net, limiter=limiter)
    assert refused["success"] is False and refused["error_code"] == "race_rate_limited"
    assert refused["retry_after_seconds"] > 0
    assert sum(len(r.sockets) for r in net.relays.values()) == opened
    # The slot is released after a race, so another caller races.
    assert (await run(client, new_key(), operator, net, limiter=limiter))["success"] is True


async def test_bad_requests_are_refused_without_racing(client, patron, operator):
    net = network()
    with pytest.raises(service.RelayUsageError, match="proven patron npub"):
        await service.run_race(client, npub="", relays=None, pings=5, listed=[], limiter=race.RaceLimiter(),
                               runner=race.Race(connector=net.connect), operator_privkey=operator.hex(), vantage=VANTAGE)
    with pytest.raises(service.RelayUsageError, match="pings must be one of 5, 10, 20"):
        await run(client, patron, operator, net, pings=7)
    with pytest.raises(service.RelayUsageError, match="exactly 3"):
        await run(client, patron, operator, net, relays=["wss://a.example"])
    with pytest.raises(service.RelayUnavailable, match="operator Nostr key"):
        await service.run_race(client, npub=npub_of(patron), relays=None, pings=5, listed=[], limiter=race.RaceLimiter(),
                               runner=race.Race(connector=net.connect), operator_privkey=None, vantage=VANTAGE)
    assert all(not r.sockets for r in net.relays.values())


async def test_the_tool_races_through_the_paid_tool_gate_under_the_callers_npub(
    ledger, installed_client, relay, patron, operator, monkeypatch,  # noqa: F811
):
    net = network()
    monkeypatch.setattr(server, "_race", race.Race(connector=net.connect, timeout=0.2, deadline_seconds=5))
    monkeypatch.setattr(server, "_race_limiter", race.RaceLimiter())
    monkeypatch.setattr(server.runtime, "_get_nsec_hex", lambda: operator.hex())

    async def listed():
        return {"relays": [{"url": u} for u in VERIFIED_RELAYS]}

    monkeypatch.setattr(server._discovery, "relays", listed)
    npub = npub_of(patron)
    out = await server.run_race(npub=npub)
    assert out["success"] is True and out["vantage"] == VANTAGE
    assert ledger["debits"] == [(server.RUN_RACE_UUID, npub, 0)]
    assert relay.calls[-1][0] == "leaderboard_record"
