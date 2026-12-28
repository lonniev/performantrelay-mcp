"""Speedometer relay discovery: NIP-66 parsing, normalization, fallbacks and the cache."""

from __future__ import annotations

import json

import pytest

from performantrelay_mcp import relay_discovery as rd
from performantrelay_mcp import server

NOW = 1_800_000_000


def monitor_event(url, *, monitor="m1", age=60, rtt=100, tags=(), content=None):
    base = [["d", url], ["rtt-open", str(rtt)]] if rtt is not None else [["d", url]]
    return {
        "kind": 30166, "pubkey": monitor, "created_at": NOW - age,
        "tags": base + [list(t) for t in tags],
        "content": json.dumps(content) if content is not None else "",
    }


@pytest.mark.parametrize(("raw", "expected"), [
    ("wss://Relay.Example.com/", "wss://relay.example.com"),
    ("wss://relay.example.com:443/inbox/", "wss://relay.example.com/inbox"),
    ("wss://relay.example.com:7777", "wss://relay.example.com:7777"),
    ("wss://[2001:DB8::1]:7777/", "wss://[2001:db8::1]:7777"),
    ("  wss://relay.example.com  ", "wss://relay.example.com"),
    ("ws://relay.example.com", None),
    ("https://relay.example.com", None),
    ("wss://user:pw@relay.example.com", None),
    ("wss://relay.example.com/?x=1", None),
    ("wss://abcdef.onion", None),
    ("wss://relay.example.com:99999", None),
    ("wss://" + "a" * 210 + ".com", None),
    (42, None),
])
def test_normalize_relay_url(raw, expected):
    assert rd.normalize_relay_url(raw) == expected


def test_nip66_keeps_fresh_race_ready_relays_most_watched_first():
    events = [
        monitor_event("wss://busy.example/", monitor="m1", rtt=300, content={"name": "Busy"}),
        monitor_event("wss://busy.example", monitor="m2", rtt=200),
        monitor_event("wss://quick.example", monitor="m1", rtt=50),
        monitor_event("wss://slow.example", monitor="m1", rtt=900),
        monitor_event("wss://stale.example", age=rd.FRESH_SECONDS + 1),
        monitor_event("wss://performant.tollbooth-dpyc.org"),
        monitor_event("wss://170.75.160.23"),
        monitor_event("wss://[2001:db8::1]:7777"),
        {"kind": 1, "created_at": NOW, "tags": [["d", "wss://note.example"]]},
    ]
    out = rd.relays_from_nip66(events, now=NOW, exclude=["wss://performant.tollbooth-dpyc.org"])
    assert out == [
        {"url": "wss://busy.example", "name": "Busy", "monitors": 2, "rtt_open_ms": 250, "country": None, "cloud": None},
        {"url": "wss://quick.example", "name": "", "monitors": 1, "rtt_open_ms": 50, "country": None, "cloud": None},
        {"url": "wss://slow.example", "name": "", "monitors": 1, "rtt_open_ms": 900, "country": None, "cloud": None},
    ]


@pytest.mark.parametrize(("tags", "content"), [
    ([("R", "auth")], None),
    ([("R", "payment")], None),
    ([], {"limitation": {"auth_required": True}}),
    ([], {"limitation": {"payment_required": True}}),
    ([], {"limitation": {"restricted_writes": True}}),
    ([("k", "!24133")], None),
    ([("k", "1"), ("k", "7")], None),
])
def test_nip66_drops_relays_that_cannot_take_the_race(tags, content):
    refused = monitor_event("wss://closed.example", monitor="m2", tags=tags, content=content)
    # One monitor's refusal outweighs another monitor's clean report.
    events = [monitor_event("wss://closed.example", monitor="m1"), refused]
    assert rd.relays_from_nip66(events, now=NOW) == []


def test_nip66_keeps_relays_whose_requirements_are_negated_or_that_accept_24133():
    events = [
        monitor_event("wss://open.example", tags=[("R", "!auth"), ("R", "!payment"), ("k", "!1")]),
        monitor_event("wss://nip46.example", tags=[("k", "24133"), ("k", "1")]),
    ]
    assert [r["url"] for r in rd.relays_from_nip66(events, now=NOW)] == ["wss://nip46.example", "wss://open.example"]


def test_verified_relays_lead_and_the_list_is_capped():
    found = [{"url": f"wss://r{i}.example", "name": "", "monitors": 1, "rtt_open_ms": i} for i in range(300)]
    found.insert(5, {"url": "wss://offchain.pub", "name": "Offchain", "monitors": 9, "rtt_open_ms": 80})
    out = rd.with_verified(found)
    assert [r["url"] for r in out[:3]] == list(rd.VERIFIED_RELAYS)
    assert out[1] == {"url": "wss://offchain.pub", "name": "Offchain", "monitors": 9, "rtt_open_ms": 80, "country": None, "cloud": None, "verified": True}
    assert len(out) == rd.MAX_RELAYS
    assert len({r["url"] for r in out}) == len(out)
    assert all(not r["verified"] for r in out[3:])


def test_nostr_watch_list_is_normalized_and_deduplicated():
    payload = {"relays": ["wss://a.example/", "wss://A.example", "ws://b.example", "wss://x.onion", "wss://23.182.128.106", "wss://c.example"], "total": 6}
    assert [r["url"] for r in rd.relays_from_nostr_watch(payload)] == ["wss://a.example", "wss://c.example"]


class Clock:
    def __init__(self):
        self.now = NOW

    def __call__(self):
        return self.now


def discovery(monitor_answers, watch=None, clock=None):
    calls = {"monitor": 0, "watch": 0, "since": []}

    async def fetch_monitor(monitor, since):
        calls["monitor"] += 1
        calls["since"].append(since)
        answer = monitor_answers.get(monitor, [])
        if isinstance(answer, Exception):
            raise answer
        return answer

    async def fetch_watch():
        calls["watch"] += 1
        if watch is None or isinstance(watch, Exception):
            raise watch or RuntimeError("nostr.watch is down")
        return watch

    d = rd.RelayDiscovery(
        monitors=("wss://m1", "wss://m2"), fetch_monitor=fetch_monitor, fetch_watch=fetch_watch,
        clock=clock or Clock(), exclude=["wss://performant.tollbooth-dpyc.org"],
    )
    return d, calls


async def test_discovery_prefers_nip66_and_tolerates_a_failed_monitor():
    d, calls = discovery({"wss://m1": [monitor_event("wss://a.example")], "wss://m2": OSError("refused")})
    out = await d.relays()
    assert out["source"] == "nip66"
    assert out["monitors_answered"] == 1
    assert out["discovered"] == 1
    assert [r["url"] for r in out["relays"]] == [*rd.VERIFIED_RELAYS, "wss://a.example"]
    assert calls["watch"] == 0
    assert calls["since"] == [NOW - rd.FRESH_SECONDS] * 2


async def test_discovery_falls_back_to_nostr_watch_then_to_the_verified_relays():
    d, _ = discovery({}, watch={"relays": ["wss://w.example"]})
    out = await d.relays()
    assert (out["source"], out["discovered"]) == ("nostr.watch", 1)
    assert out["relays"][-1]["url"] == "wss://w.example"

    d, _ = discovery({})
    out = await d.relays()
    assert (out["source"], out["discovered"], out["monitors_answered"]) == ("fallback", 0, 0)
    assert [r["url"] for r in out["relays"]] == list(rd.VERIFIED_RELAYS)


async def test_discovery_caches_and_a_failed_refresh_keeps_the_last_good_list():
    clock = Clock()
    answers = {"wss://m1": [monitor_event("wss://a.example")]}
    d, calls = discovery(answers, clock=clock)
    first = await d.relays()
    clock.now += 60
    assert await d.relays() is first
    assert calls["monitor"] == 2

    answers.clear()
    clock.now += rd.CACHE_TTL_SECONDS
    kept = await d.relays()
    assert calls["monitor"] == 4
    assert kept["source"] == "nip66"
    assert [r["url"] for r in kept["relays"]][-1] == "wss://a.example"
    assert kept["fetched_at"] == clock.now


async def test_discover_tool_is_public_and_takes_no_arguments(monkeypatch):
    async def fake_relays():
        return {"source": "nip66", "monitors_answered": 3, "discovered": 0, "fetched_at": NOW, "relays": []}

    monkeypatch.setattr(server._discovery, "relays", fake_relays)
    tools = {t.name: t for t in await server.mcp.list_tools()}
    tool = tools["performantrelay_discover_public_relays"]
    schema = tool.parameters if hasattr(tool, "parameters") else tool.inputSchema
    assert schema.get("properties", {}) == {}
    assert (await server.discover_public_relays())["success"] is True


def test_nip66_reports_the_country_a_monitor_labelled():
    events = [
        monitor_event("wss://us.example", tags=[("l", "USA", "countryCode"), ("l", "us", "countryCode")]),
        monitor_event("wss://ie.example", monitor="m1", tags=[("l", "IRL", "countryCode")]),
        monitor_event("wss://ie.example", monitor="m2", tags=[("l", "IE", "countryCode")]),
        monitor_event("wss://odd.example", tags=[("l", "840", "countryCode")]),
        monitor_event("wss://none.example"),
    ]
    out = {r["url"]: r["country"] for r in rd.relays_from_nip66(events, now=NOW)}
    assert out == {"wss://us.example": "US", "wss://ie.example": "IE", "wss://odd.example": None, "wss://none.example": None}
    watch = rd.relays_from_nostr_watch({"relays": ["wss://a.example"]})
    assert watch == [{"url": "wss://a.example", "name": "", "monitors": 0, "rtt_open_ms": None, "country": None, "cloud": None}]


def test_nip66_reports_the_hosting_provider_and_a_country_on_a_g_tag():
    events = [
        monitor_event(
            "wss://fly.example",
            tags=[("l", "Fly.io, Inc.", "host.isp"), ("l", "US", "countryCode")],
        ),
        monitor_event(
            "wss://old.example",
            tags=[("g", "US", "countryCode"), ("g", "9q5ctr3m2", "geohash")],
        ),
    ]
    out = {r["url"]: (r["country"], r["cloud"]) for r in rd.relays_from_nip66(events, now=NOW)}
    assert out["wss://fly.example"] == ("US", "Fly.io, Inc.")
    assert out["wss://old.example"] == ("US", None)


async def test_locations_include_a_relay_ranked_below_the_picker_cap():
    events = []
    for i in range(rd.MAX_RELAYS + 5):
        events.append(monitor_event(f"wss://busy{i}.example", monitor="m1", rtt=10))
        events.append(monitor_event(f"wss://busy{i}.example", monitor="m2", rtt=10))
    events.append(
        monitor_event(
            "wss://bunker.vanderwarker.family/",
            monitor="m1",
            rtt=690,
            tags=[("l", "Akamai Technologies, Inc.", "host.isp"), ("l", "US", "countryCode")],
        )
    )
    d, _ = discovery({"wss://m1": events})
    out = await d.relays()
    listed = {r["url"] for r in out["relays"]}
    assert "wss://bunker.vanderwarker.family" not in listed
    assert out["locations"]["wss://bunker.vanderwarker.family"] == {
        "country": "US",
        "cloud": "Akamai Technologies, Inc.",
    }
