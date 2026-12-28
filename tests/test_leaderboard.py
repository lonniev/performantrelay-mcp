"""The race and leaderboard tools: one race tool, run here and always recorded; a public leaderboard."""

from __future__ import annotations

import asyncio

import pytest

from performantrelay_mcp import race, server, service
from performantrelay_mcp.config import DEFAULT_RELAY_URL
from performantrelay_mcp.relay_discovery import VERIFIED_RELAYS
from tests.helpers import FakeNetwork, FakeNostrRelay, npub_of
from tests.test_tools import ledger  # noqa: F401 - the shared paid_tool ledger fixture

URLS = [DEFAULT_RELAY_URL, *VERIFIED_RELAYS]
MINE = "wss://mine.example"


async def public(host: str) -> list[str]:
    """Every test relay resolves to a public address, without DNS."""
    return ["93.184.216.34"]


def test_race_and_leaderboard_tools_are_free_and_the_browser_submission_is_gone():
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
    assert "per hour" not in (run.description or "")
    board = tools["performantrelay_get_race_leaderboard"]
    schema = board.parameters if hasattr(board, "parameters") else board.inputSchema
    assert schema.get("properties", {}) == {}


async def test_leaderboard_is_public_and_names_each_requester(installed_client, relay, patron):
    relay.board = [{"rank": 1, "relay_url": "wss://a.example", "p50_ms": 61.5, "pings": 5,
                    "submitter_pubkey": patron.public_key.hex(), "recorded_at": 1_800_000_000}]
    out = await server.get_race_leaderboard()
    assert out == {
        "success": True, "size": 5, "window_days": 30,
        "board": [{**relay.board[0], "submitter_npub": npub_of(patron)}],
        "latest_race": None,
    }


async def test_leaderboard_outage_is_a_clean_refusal(installed_client, relay):
    relay.faults["leaderboard_top"] = ["drop_before"] * 3
    out = await server.get_race_leaderboard()
    assert out["success"] is False
    assert "did not answer leaderboard_top" in out["error"]


def network(urls=URLS, **overrides: dict) -> FakeNetwork:
    return FakeNetwork(*(FakeNostrRelay(url, **overrides.get(url, {})) for url in urls))


async def run(client, patron, operator, net, *, pings=5, relays=None, resolve=public):
    return await service.run_race(
        client, npub=npub_of(patron), relays=relays, pings=pings, resolve=resolve,
        operator_privkey=operator.hex(),
        runner=race.Race(connector=net.connect, clock=asyncio.get_running_loop().time, timeout=0.2, deadline_seconds=5),
    )


async def test_every_race_is_run_here_and_recorded(client, relay, patron, operator):
    net = network(**{VERIFIED_RELAYS[0]: {"drop": True}})
    out = await run(client, patron, operator, net)
    assert out["success"] is True
    assert out["pings"] == 5 and "vantage" not in out
    assert out["started_at"].startswith("20") and out["started_at"].endswith("+00:00")
    assert [lane["url"] for lane in out["relays"]] == URLS
    for lane in out["relays"]:
        assert lane["warmup"]["n"] == 0
        assert [p["n"] for p in lane["pings"]] == [1, 2, 3, 4, 5]
        assert set(lane["summary"]) == {"write_p50_ms", "write_p95_ms", "deliver_p50_ms", "deliver_p95_ms", "success_pct"}
    # Every ping is the operator's, so no patron pays for a race.
    sent = [e for r in net.relays.values() for _, e in r.received]
    assert {e["pubkey"] for e in sent} == {operator.public_key.hex()}
    method, params = relay.calls[-1]
    assert method == "leaderboard_submit"
    assert params[0] == patron.public_key.hex()
    assert [r["relay_url"] for r in params[1]] == [u for u in URLS if u != VERIFIED_RELAYS[0]]
    assert all(r["attempted"] == 5 and len(r["deliver_ms"]) == 5 for r in params[1])
    board = out["leaderboard"]
    assert board["recorded"] is True and board["reason"] is None
    assert set(board["ranked"]) == {u for u in URLS if u != VERIFIED_RELAYS[0]}
    assert all(row["submitter_npub"] == npub_of(patron) for row in board["board"])


async def test_the_caller_chooses_any_public_wss_relays_like_an_agent_would(client, relay, patron, operator):
    net = network([DEFAULT_RELAY_URL, MINE])
    out = await run(client, patron, operator, net, relays=["wss://MINE.example/"])
    assert [lane["url"] for lane in out["relays"]] == [DEFAULT_RELAY_URL, MINE]
    assert [r["relay_url"] for r in relay.calls[-1][1][1]] == [DEFAULT_RELAY_URL, MINE]


async def test_a_relay_on_a_private_address_is_refused_before_any_socket_opens(client, relay, patron, operator):
    async def internal(host: str) -> list[str]:
        return ["10.0.0.7"]

    net = network()
    with pytest.raises(service.RelayUsageError, match="public address"):
        await run(client, patron, operator, net, relays=["wss://intranet.example"], resolve=internal)
    assert all(not r.sockets for r in net.relays.values())
    assert not relay.calls


async def test_a_race_nobody_finished_cleanly_records_nothing(client, relay, patron, operator):
    out = await run(client, patron, operator, network(**{u: {"refuse": True} for u in URLS}))
    assert out["success"] is True and out["leader"] is None
    assert out["leaderboard"] == {"size": 5, "window_days": 30, "recorded": False, "ranked": {}, "board": None,
                                  "reason": "no relay delivered every ping, so nothing was recorded"}
    submits = [params for m, params in relay.calls if m == "leaderboard_submit"]
    # Nothing goes on the leaderboard, but the race is still kept as the latest race.
    assert [params[1] for params in submits] == [[]]
    assert submits[0][2]["race_id"] == out["race_id"] and submits[0][2]["leader"] is None


async def test_a_relay_refusing_the_record_never_spoils_the_race(client, relay, patron, operator):
    relay.leaderboard_error = "results must list 1 to 6 relay results"
    out = await run(client, patron, operator, network())
    assert out["success"] is True and out["leader"] is not None
    assert out["leaderboard"]["recorded"] is False and "1 to 6" in out["leaderboard"]["reason"]


async def test_races_are_not_rate_limited(client, relay, patron, operator):
    net = network()
    for _ in range(8):
        assert (await run(client, patron, operator, net))["success"] is True
    assert sum(1 for m, _ in relay.calls if m == "leaderboard_submit") == 8


async def test_bad_requests_are_refused_without_racing(client, patron, operator):
    net = network()
    with pytest.raises(service.RelayUsageError, match="proven patron npub"):
        await service.run_race(client, npub="", relays=None, pings=5,
                               runner=race.Race(connector=net.connect), operator_privkey=operator.hex())
    with pytest.raises(service.RelayUsageError, match="pings must be one of 5, 10, 20"):
        await run(client, patron, operator, net, pings=7)
    with pytest.raises(service.RelayUsageError, match="at most 5"):
        await run(client, patron, operator, net, relays=[f"wss://r{i}.example" for i in range(6)])
    with pytest.raises(service.RelayUnavailable, match="operator Nostr key"):
        await service.run_race(client, npub=npub_of(patron), relays=None, pings=5,
                               runner=race.Race(connector=net.connect), operator_privkey=None)
    assert all(not r.sockets for r in net.relays.values())


async def test_the_tool_races_through_the_paid_tool_gate_under_the_callers_npub(
    ledger, installed_client, relay, patron, operator, monkeypatch,  # noqa: F811
):
    net = network()
    monkeypatch.setattr(server, "_race", race.Race(connector=net.connect, timeout=0.2, deadline_seconds=5))
    monkeypatch.setattr(server.runtime, "_get_nsec_hex", lambda: operator.hex())
    monkeypatch.setattr(race, "resolve_host", public)
    npub = npub_of(patron)
    out = await server.run_race(npub=npub)
    assert out["success"] is True
    assert ledger["debits"] == [(server.RUN_RACE_UUID, npub, 0)]
    assert relay.calls[-1][0] == "leaderboard_submit"


async def test_every_race_is_kept_whole_as_the_latest_race(installed_client, client, relay, patron, operator):
    out = await run(client, patron, operator, network())
    method, params = relay.calls[-1]
    assert method == "leaderboard_submit" and len(params) == 3
    assert params[2] == {k: out[k] for k in ("race_id", "started_at", "pings", "leader", "relays")}
    assert relay.latest_race == params[2]
    board = await server.get_race_leaderboard()
    assert board["latest_race"] == params[2]


async def test_leaderboard_from_a_relay_without_latest_race_answers_none(installed_client, relay, patron):
    relay.board = []
    original = relay.dispatch

    def old_relay(method, params):
        out = original(method, params)
        if method == "leaderboard_top":
            out["result"].pop("latest_race", None)
        return out

    relay.dispatch = old_relay
    out = await server.get_race_leaderboard()
    assert out["success"] is True and out["latest_race"] is None
