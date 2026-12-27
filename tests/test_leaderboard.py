"""Speedometer leaderboard tools: public reads, proven-npub submissions, the relay's refusals."""

from __future__ import annotations

from performantrelay_mcp import server, service
from tests.helpers import npub_of
from tests.test_tools import ledger  # noqa: F401 - the shared paid_tool ledger fixture


def result(url, p50, attempted=5):
    return {"relay_url": url, "attempted": attempted, "deliver_ms": [p50 - 2, p50 - 1, p50, p50 + 1, p50 + 2][:attempted]}


def test_leaderboard_tools_are_free():
    for uuid in (server.DISCOVER_PUBLIC_RELAYS_UUID, server.GET_RACE_LEADERBOARD_UUID, server.SUBMIT_RACE_RESULTS_UUID):
        assert server.TOOL_REGISTRY[uuid].category == "free"


async def test_leaderboard_is_public_and_names_each_submitter_by_npub(installed_client, relay, patron):
    relay.board = [{"rank": 1, "relay_url": "wss://a.example", "p50_ms": 61.5, "pings": 5,
                    "submitter_pubkey": patron.public_key.hex(), "recorded_at": 1_800_000_000}]
    out = await server.get_race_leaderboard()
    assert out == {
        "success": True, "size": 5, "window_days": 30,
        "board": [{**relay.board[0], "submitter_npub": npub_of(patron)}],
    }
    tools = {t.name: t for t in await server.mcp.list_tools()}
    tool = tools["performantrelay_get_race_leaderboard"]
    schema = tool.parameters if hasattr(tool, "parameters") else tool.inputSchema
    assert schema.get("properties", {}) == {}


async def test_leaderboard_outage_is_a_clean_refusal(installed_client, relay):
    relay.faults["leaderboard_top"] = ["drop_before"] * 3
    out = await server.get_race_leaderboard()
    assert out["success"] is False
    assert "did not answer leaderboard_top" in out["error"]


async def test_submit_forwards_results_under_the_proven_npub(ledger, installed_client, relay, patron):  # noqa: F811
    npub = npub_of(patron)
    results = [result("wss://performant.tollbooth-dpyc.org", 60), result("wss://relay.snort.social", 150)]
    out = await server.submit_race_results(results=results, npub=npub)
    assert out["success"] is True
    assert ledger["debits"] == [(server.SUBMIT_RACE_RESULTS_UUID, npub, 0)]
    assert relay.calls[-1] == ("leaderboard_submit", [patron.public_key.hex(), results])
    assert out["ranked"] == {"wss://performant.tollbooth-dpyc.org": 1, "wss://relay.snort.social": 2}
    assert [row["submitter_npub"] for row in out["board"]] == [npub, npub]


async def test_submit_surfaces_the_relays_refusal(ledger, installed_client, relay, patron):  # noqa: F811
    relay.leaderboard_error = "rate limited: at most 12 race submissions per hour per npub"
    out = await server.submit_race_results(results=[result("wss://a.example", 80)], npub=npub_of(patron))
    assert out["success"] is False
    assert "rate limited" in out["error"]


async def test_submit_needs_a_patron_npub_and_some_results(installed_client, relay, patron):
    import pytest

    with pytest.raises(service.RelayUsageError, match="proven patron npub"):
        await service.submit_race_results(installed_client, npub="", results=[result("wss://a.example", 80)])
    with pytest.raises(service.RelayUsageError, match="at least one"):
        await service.submit_race_results(installed_client, npub=npub_of(patron), results=[])
    assert not any(method == "leaderboard_submit" for method, _ in relay.calls)
