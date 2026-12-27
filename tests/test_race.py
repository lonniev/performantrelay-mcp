"""The race engine: relay choice, public hosts only, warm start, warm-up ping, not-started lanes, deadline, scoring and limits."""

from __future__ import annotations

import asyncio
import re
from pathlib import Path

import pytest
from pynostr.event import Event

from performantrelay_mcp import race
from performantrelay_mcp.config import DEFAULT_RELAY_URL
from performantrelay_mcp.errors import RelayUsageError
from performantrelay_mcp.relay_discovery import VERIFIED_RELAYS
from tests.helpers import FakeNetwork, FakeNostrRelay, new_key

A, B, C = "wss://a.example", "wss://b.example", "wss://c.example"
FRONTEND = Path(__file__).resolve().parents[1] / "frontend" / "src"


def fast_race(network: FakeNetwork, *, timeout: float = 0.5, deadline: float = 5.0) -> race.Race:
    return race.Race(connector=network.connect, clock=asyncio.get_running_loop().time, timeout=timeout, deadline_seconds=deadline)


@pytest.fixture
def probes():
    key = new_key()
    return key, *race.sign_probes(key.hex(), 5)


# --- probes ---------------------------------------------------------------


def test_probes_are_signed_operator_pings_addressed_to_the_operator(probes):
    key, events, warmup = probes
    assert len(events) == 5
    for n, e in enumerate([warmup, *events]):
        assert e["kind"] == race.PROBE_KIND == 24133
        assert e["pubkey"] == key.public_key.hex()
        assert e["tags"] == [["p", key.public_key.hex()]]
        assert f"ping {n} " in e["content"]
        assert Event.from_dict(e).verify()
    assert len({e["id"] for e in [warmup, *events]}) == 6


def test_the_subscriber_listens_for_exactly_these_pings(probes):
    key, events, warmup = probes
    flt = race.subscriber_filter([*events, warmup])
    assert flt == {"kinds": [24133], "authors": [key.public_key.hex()], "#p": [key.public_key.hex()],
                   "since": events[0]["created_at"] - 5}


# --- picks ----------------------------------------------------------------


def test_no_picks_race_the_verified_three():
    assert race.choose_relays(None) == [DEFAULT_RELAY_URL, *VERIFIED_RELAYS]
    assert race.choose_relays([]) == [DEFAULT_RELAY_URL, *VERIFIED_RELAYS]


def test_any_one_to_five_wss_relays_race_in_canonical_form():
    assert race.choose_relays(["wss://A.example/"]) == [DEFAULT_RELAY_URL, A]
    five = [A, B, C, "wss://d.example", "wss://mine.example/nostr"]
    assert race.choose_relays(["wss://a.example:443", *five[1:]]) == [DEFAULT_RELAY_URL, *five]


def test_performantrelay_always_races_first_and_never_counts_against_the_cap():
    five = [A, B, C, "wss://d.example", "wss://e.example"]
    # Left out: added. Listed anywhere, in any spelling: kept once, first, and not counted.
    assert race.choose_relays([B, A]) == [DEFAULT_RELAY_URL, B, A]
    assert race.choose_relays([B, DEFAULT_RELAY_URL + "/", A, DEFAULT_RELAY_URL]) == [DEFAULT_RELAY_URL, B, A]
    assert race.choose_relays([*five, DEFAULT_RELAY_URL]) == [DEFAULT_RELAY_URL, *five]
    # Only PerformantRelay listed: it races the verified three.
    assert race.choose_relays([DEFAULT_RELAY_URL]) == [DEFAULT_RELAY_URL, *VERIFIED_RELAYS]


@pytest.mark.parametrize(("picks", "message"), [
    ([A, B, C, "wss://d.example", "wss://e.example", "wss://f.example"], "at most 5"),
    ([A, B, "https://c.example"], "not a raceable"),
    ([A, B, "wss://10.0.0.1"], "not a raceable"),
    ([A, B, "wss://a.example/"], "picked twice"),
])
def test_picks_that_break_the_rules_are_refused(picks, message):
    with pytest.raises(RelayUsageError, match=message):
        race.choose_relays(picks)


def _resolver(table: dict[str, list[str]]):
    async def resolve(host: str) -> list[str]:
        if host not in table:
            raise OSError("no such host")
        return table[host]

    return resolve


async def test_only_relays_that_resolve_to_public_addresses_race():
    resolve = _resolver({"a.example": ["93.184.216.34", "2606:2800:220:1::1"], "b.example": ["104.16.0.1"]})
    # PerformantRelay is never looked up; public relays pass.
    await race.require_public([DEFAULT_RELAY_URL, A, B], resolve)


@pytest.mark.parametrize(("addresses", "message"), [
    (["127.0.0.1"], "public address"),
    (["10.1.2.3"], "public address"),
    (["169.254.169.254"], "public address"),
    (["::1"], "public address"),
    (["93.184.216.34", "192.168.0.9"], "public address"),
    ([], "public address"),
    (None, "does not resolve"),
])
async def test_a_relay_on_a_private_or_unknown_address_is_refused(addresses, message):
    table = {} if addresses is None else {"sneaky.example": addresses}
    with pytest.raises(RelayUsageError, match=message):
        await race.require_public([DEFAULT_RELAY_URL, "wss://sneaky.example"], _resolver(table))


# --- the race -------------------------------------------------------------


async def test_a_warm_race_starts_every_lane_together_after_all_are_ready(probes):
    _, events, warmup = probes
    slow = FakeNostrRelay(A, eose_delay=0.15, deliver_delay=0.02)
    quick = FakeNostrRelay(B, deliver_delay=0.005)
    lanes = await fast_race(FakeNetwork(slow, quick)).run([A, B], events, warmup)
    # No lane publishes until the slowest lane has its EOSE.
    first_publish = min(at for r in (slow, quick) for at, _ in r.received)
    assert first_publish >= max(slow.eose_sent)
    for lane, relay in zip(lanes, (slow, quick), strict=True):
        assert not lane.not_started and lane.error is None
        assert lane.connect_ms is not None and lane.read_ms is not None
        assert lane.warmup is not None and lane.warmup.n == 0 and lane.warmup.ok
        assert [p.n for p in lane.pings] == [1, 2, 3, 4, 5]
        assert all(p.ok and p.write_ms is not None and p.deliver_ms >= p.write_ms for p in lane.pings)
        # One warm-up, then the scored pings, all on the same two sockets.
        assert [e["id"] for _, e in relay.received] == [warmup["id"], *(e["id"] for e in events)]
        assert len(relay.sockets) == 2 and all(s.closed for s in relay.sockets)
    assert lanes[0].read_ms >= 150
    assert race.leader(lanes, 5) == B


async def test_a_relay_that_cannot_get_ready_did_not_start_and_is_not_penalized(probes):
    _, events, warmup = probes
    network = FakeNetwork(FakeNostrRelay(A), FakeNostrRelay(B, down=True), FakeNostrRelay(C, no_eose=True))
    lanes = await fast_race(network, timeout=0.1).run([A, B, C], events, warmup)
    ok, down, stuck = lanes
    assert not ok.not_started and len(ok.pings) == 5
    assert down.not_started and down.error == "could not connect" and down.pings == [] and down.warmup is None
    assert stuck.not_started and stuck.error == "no EOSE" and stuck.connect_ms is not None and stuck.pings == []
    assert network.relays[C].received == []
    assert race.leader(lanes, 5) == A
    assert [r["relay_url"] for r in race.eligible_results(lanes, 5)] == [A]
    assert race.lane_dict(down)["summary"]["success_pct"] == 0


async def test_refused_and_undelivered_pings_are_misses_that_can_never_lead(probes):
    _, events, warmup = probes
    network = FakeNetwork(FakeNostrRelay(A, refuse=True), FakeNostrRelay(B, drop=True), FakeNostrRelay(C, deliver_delay=0.03))
    refused, dropped, slow = await fast_race(network, timeout=0.1).run([A, B, C], events, warmup)
    assert all(p.write_ms is not None and p.deliver_ms is None and not p.ok and p.message == "blocked: no" for p in refused.pings)
    assert all(p.write_ms is not None and p.deliver_ms is None and not p.ok for p in dropped.pings)
    assert race.leader([refused, dropped, slow], 5) == C
    assert [r["relay_url"] for r in race.eligible_results([refused, dropped, slow], 5)] == [C]


async def test_pings_after_the_race_deadline_count_as_missed(probes):
    _, events, warmup = probes
    network = FakeNetwork(FakeNostrRelay(A, drop=True), FakeNostrRelay(B))
    loop = asyncio.get_running_loop()
    t0 = loop.time()
    dropped, fine = await fast_race(network, timeout=0.1, deadline=0.25).run([A, B], events, warmup)
    assert loop.time() - t0 < 1.0
    assert [p.message for p in dropped.pings][-2:] == ["race deadline", "race deadline"]
    assert all(p.ok for p in fine.pings)


def lane(url: str, delivers: list[float | None], *, not_started: bool = False) -> race.Lane:
    return race.Lane(url, pings=[race.Ping(i + 1, d, d, d is not None, "") for i, d in enumerate(delivers)], not_started=not_started)


def test_the_leader_is_the_lowest_delivery_p50_and_ties_go_to_the_lowest_total():
    lanes = [lane(A, [50, 60, 70, 80, 300]), lane(B, [40, 60, 70, 80, 90]), lane(C, [10, 10, 10, 10, None])]
    assert race.leader(lanes, 5) == B  # same p50 (70); B's total is lower; C missed a ping
    assert race.leader([lane(A, [10, 10, 10])], 5) is None  # fewer pings than attempted
    assert race.leader([lane(A, [10] * 5, not_started=True)], 5) is None
    summary = race.summarize(lanes[2])
    assert summary == {"write_p50_ms": 10, "write_p95_ms": 10, "deliver_p50_ms": 10, "deliver_p95_ms": 10, "success_pct": 80}


def test_nearest_rank_percentile_matches_the_relay_and_console():
    assert race.percentile([], 50) is None
    assert race.percentile([90, 60, 70, 300, 80], 50) == 80
    assert race.percentile(list(range(1, 21)), 95) == 19


# --- limits ---------------------------------------------------------------


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_each_caller_and_everyone_together_get_a_bounded_number_of_races_an_hour():
    clock = Clock()
    limits = race.RaceLimiter(per_caller=2, per_window=3, concurrent=5, window=3600, clock=clock)
    assert limits.try_start("alice") is None
    assert limits.try_start("alice") is None
    refused = limits.try_start("alice")
    assert refused is not None and refused["error_code"] == "race_rate_limited"
    assert "2 races per hour per npub" in refused["error"] and refused["retry_after_seconds"] == 3600
    assert limits.try_start("bob") is None
    everyone = limits.try_start("carol")
    assert everyone is not None and "3 races per hour in all" in everyone["error"]
    clock.now += 3600
    assert limits.try_start("alice") is None


def test_only_so_many_races_run_at_once():
    limits = race.RaceLimiter(per_caller=10, per_window=10, concurrent=1, clock=Clock())
    assert limits.try_start("alice") is None
    busy = limits.try_start("bob")
    assert busy is not None and busy["retry_after_seconds"] == race.BUSY_RETRY_SECONDS
    limits.finish()
    assert limits.try_start("bob") is None


def test_the_shipped_limits():
    assert (race.RACES_PER_CALLER_PER_HOUR, race.RACES_PER_HOUR, race.CONCURRENT_RACES) == (6, 60, 2)
    # Pre-race steps (two timeouts at most) plus the race deadline stay well under a minute.
    assert 2 * race.PING_TIMEOUT_SECONDS + race.RACE_DEADLINE_SECONDS <= 40


# --- one set of rules -----------------------------------------------------


def _ts_const(path: Path, name: str) -> str:
    match = re.search(rf"export const {name}\b[^=]*=\s*([^;]+);", path.read_text())
    assert match, f"{name} not found in {path.name}"
    return match.group(1).strip()


def test_the_consoles_choices_match_what_the_race_accepts():
    speedometer = FRONTEND / "lib" / "speedometer.ts"
    assert int(_ts_const(speedometer, "DEFAULT_PINGS")) == race.DEFAULT_PINGS
    assert tuple(int(n) for n in re.findall(r"\d+", _ts_const(speedometer, "PING_COUNTS"))) == race.PING_COUNTS
    assert tuple(re.findall(r'"(wss://[^"]+)"', _ts_const(speedometer, "PUBLIC_RELAYS"))) == VERIFIED_RELAYS
    assert 1 <= int(_ts_const(FRONTEND / "lib" / "competitors.ts", "PICK_COUNT")) <= race.MAX_COMPETITORS
