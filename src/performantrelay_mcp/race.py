"""The Speedometer race, run by this MCP from its own host (AWS us-east-1).

There is one race and it runs here: the console and agents both choose the
relays and call performantrelay_run_race, and every race is recorded on the
leaderboard. Every figure is a round trip:

    connect   both sockets open
    read      REQ -> EOSE on a fresh subscription
    write     EVENT -> OK, on the publisher socket
    deliver   EVENT sent -> the same event arriving on the subscriber socket

Connection setup happens here but outside the race: every relay is connected
and subscribed before it starts, all ready lanes start together, and each
sends one unscored warm-up ping before its scored pings on the same sockets. A relay that cannot get ready is
marked not started and is neither scored nor penalized.

The pings are ephemeral kind 24133 events signed by the operator key this
service already holds, p-tagged to itself. PerformantRelay admits exactly
those unbilled; public relays take them like any other ephemeral event.

The race rules (kind, ping counts, relay count, timeouts, the leader and what
is eligible for the leaderboard) are defined here once, and tests/test_race.py
checks the few the console shows (ping counts, the default competitors)
against them.
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import json
import logging
import math
import time
import uuid
from collections import deque
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol
from urllib.parse import urlsplit

from performantrelay_mcp.config import DEFAULT_RELAY_URL
from performantrelay_mcp.errors import RelayUsageError
from performantrelay_mcp.performant_relay_client import private_key
from performantrelay_mcp.relay_discovery import VERIFIED_RELAYS, normalize_relay_url, raceable_host

PROBE_KIND = 24133
#: The ping counts a race offers, as the relay's leaderboard accepts them.
PING_COUNTS: tuple[int, ...] = (5, 10, 20)
DEFAULT_PINGS = 5
#: The most relays a caller may race against PerformantRelay, which always races.
MAX_COMPETITORS = 5
#: A ping (and each pre-race step) gives up after this long.
PING_TIMEOUT_SECONDS = 5.0
#: Once the lanes start, every ping must be sent within this; later ones count as missed.
#: With the pre-race steps (at most two timeouts) a race stays well under a minute.
RACE_DEADLINE_SECONDS = 25.0

#: Rate limits, so a race cannot be used as a load generator against public relays.
RACES_PER_CALLER_PER_HOUR = 6
RACES_PER_HOUR = 60
CONCURRENT_RACES = 2
LIMIT_WINDOW_SECONDS = 3600
#: What a caller is told to wait when every concurrent slot is busy.
BUSY_RETRY_SECONDS = 10

logger = logging.getLogger(__name__)

Clock = Callable[[], float]
Pick = Callable[[list[Any]], bool]
Arrival = tuple[list[Any] | None, float]


class Socket(Protocol):
    async def send(self, message: str) -> None: ...

    async def recv(self) -> str | bytes: ...

    async def close(self) -> None: ...


Connector = Callable[[str, float], Awaitable[Socket]]


async def websocket_connector(url: str, timeout: float) -> Socket:
    """A real WebSocket to one relay."""
    from websockets.asyncio.client import connect

    # A relay that never finishes the closing handshake must not hold the race open.
    return await connect(url, open_timeout=timeout, close_timeout=1, max_size=2**20, ping_interval=None)


# ---------------------------------------------------------------------------
# Picks and probes
# ---------------------------------------------------------------------------


def choose_relays(relays: Sequence[str] | None) -> list[str]:
    """PerformantRelay first, then the caller's 1 to MAX_COMPETITORS other relays, or the verified three.

    PerformantRelay always races: it is added when the caller leaves it out,
    and listing it is allowed but never counts against the cap.
    """
    picks: list[str] = []
    for raw in relays or ():
        url = normalize_relay_url(raw)
        if url is None or not raceable_host(url):
            raise RelayUsageError(f"{raw!r} is not a raceable wss:// relay URL")
        if url == DEFAULT_RELAY_URL:
            continue
        if url in picks:
            raise RelayUsageError(f"{url} is picked twice")
        picks.append(url)
    if len(picks) > MAX_COMPETITORS:
        raise RelayUsageError(f"pick at most {MAX_COMPETITORS} relays to race against PerformantRelay")
    return [DEFAULT_RELAY_URL, *(picks or VERIFIED_RELAYS)]


Resolver = Callable[[str], Awaitable[list[str]]]


async def resolve_host(host: str) -> list[str]:
    """Every address `host` resolves to."""
    infos = await asyncio.get_running_loop().getaddrinfo(host, 443)
    return [str(info[4][0]) for info in infos]


async def require_public(urls: Sequence[str], resolve: Resolver | None = None) -> None:
    """Refuses a relay that does not resolve, or resolves to any non-public address.

    A race opens sockets from this host, so a caller's URL must never reach
    loopback, private or link-local addresses.
    """
    resolve = resolve or resolve_host
    for url in urls:
        if url == DEFAULT_RELAY_URL:
            continue
        host = urlsplit(url).hostname or ""
        try:
            addresses = await resolve(host)
        except OSError as exc:
            raise RelayUsageError(f"{url} does not resolve") from exc
        if not addresses or not all(ipaddress.ip_address(a.split("%")[0]).is_global for a in addresses):
            raise RelayUsageError(f"{url} does not resolve to a public address")


def sign_probes(operator_privkey: str, count: int, *, created_at: int | None = None) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The scored pings 1..count and the warm-up ping 0, signed by the operator and p-tagged to it."""
    from pynostr.event import Event  # type: ignore[import-untyped]

    key = private_key(operator_privkey)
    author = key.public_key.hex()
    at = int(time.time()) if created_at is None else created_at

    def probe(n: int) -> dict[str, Any]:
        event = Event(
            pubkey=author,
            kind=PROBE_KIND,
            content=f"performantrelay race ping {n} {uuid.uuid4()}",
            created_at=at,
            tags=[["p", author]],
        )
        event.sign(key.hex())
        return event.to_dict()

    return [probe(n) for n in range(1, count + 1)], probe(0)


def subscriber_filter(events: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """The subscriber's filter for these pings: their kind, their author and the npubs their p tags name."""
    authors = sorted({e["pubkey"] for e in events})
    recipients = sorted({t[1] for e in events for t in e["tags"] if len(t) > 1 and t[0] == "p"})
    flt: dict[str, Any] = {"kinds": [PROBE_KIND], "authors": authors, "since": min(e["created_at"] for e in events) - 5}
    if recipients:
        flt["#p"] = recipients
    return flt


# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------


@dataclass
class Ping:
    n: int
    write_ms: float | None
    deliver_ms: float | None
    ok: bool
    message: str

    def to_dict(self) -> dict[str, Any]:
        return {"n": self.n, "write_ms": self.write_ms, "deliver_ms": self.deliver_ms, "ok": self.ok, "message": self.message}


@dataclass
class Lane:
    url: str
    connect_ms: float | None = None
    read_ms: float | None = None
    #: The scored pings only.
    pings: list[Ping] = field(default_factory=list)
    #: Sent before the scored pings and shown, never scored.
    warmup: Ping | None = None
    error: str | None = None
    #: The relay could not connect and subscribe before the start.
    not_started: bool = False


def percentile(samples: Sequence[float], p: float) -> float | None:
    """Nearest-rank percentile, as the relay and the console compute it."""
    if not samples:
        return None
    ordered = sorted(samples)
    rank = math.ceil(p / 100 * len(ordered))
    return ordered[min(len(ordered) - 1, max(0, rank - 1))]


def summarize(lane: Lane) -> dict[str, Any]:
    writes = [p.write_ms for p in lane.pings if p.write_ms is not None]
    delivers = [p.deliver_ms for p in lane.pings if p.deliver_ms is not None]
    good = sum(1 for p in lane.pings if p.ok)
    return {
        "write_p50_ms": percentile(writes, 50),
        "write_p95_ms": percentile(writes, 95),
        "deliver_p50_ms": percentile(delivers, 50),
        "deliver_p95_ms": percentile(delivers, 95),
        "success_pct": round(good / len(lane.pings) * 100) if lane.pings else 0,
    }


def lane_dict(lane: Lane) -> dict[str, Any]:
    return {
        "url": lane.url,
        "not_started": lane.not_started,
        "error": lane.error,
        "connect_ms": lane.connect_ms,
        "read_ms": lane.read_ms,
        "warmup": lane.warmup.to_dict() if lane.warmup else None,
        "pings": [p.to_dict() for p in lane.pings],
        "summary": summarize(lane),
    }


def _clean(lane: Lane, attempted: int) -> list[float] | None:
    """Every scored ping's delivery, when the lane started and delivered all of them."""
    if lane.not_started or len(lane.pings) != attempted:
        return None
    ms = [p.deliver_ms for p in lane.pings]
    return None if any(m is None for m in ms) else [m for m in ms if m is not None]


def leader(lanes: Sequence[Lane], attempted: int) -> str | None:
    """Reliability first: among lanes that delivered every ping, the lowest delivery p50; ties go to the lowest total."""
    best: tuple[float, float, str] | None = None
    for lane in lanes:
        ms = _clean(lane, attempted)
        if not ms:
            continue
        key = (percentile(ms, 50) or 0.0, sum(ms), lane.url)
        if best is None or key[:2] < best[:2]:
            best = key
    return best[2] if best else None


def eligible_results(lanes: Sequence[Lane], attempted: int) -> list[dict[str, Any]]:
    """What the leaderboard takes: lanes that delivered every attempted ping, with every round trip."""
    out = []
    for lane in lanes:
        ms = _clean(lane, attempted)
        if ms:
            out.append({"relay_url": lane.url, "attempted": attempted, "deliver_ms": ms})
    return out


# ---------------------------------------------------------------------------
# The race
# ---------------------------------------------------------------------------


def _ms(seconds: float) -> float:
    return round(seconds * 1000, 1)


class _Link:
    """One socket and the frames it is waiting for, each stamped when it arrived."""

    def __init__(self, ws: Socket, clock: Clock) -> None:
        self.ws = ws
        self._clock = clock
        self._waiters: list[tuple[Pick, asyncio.Future[Arrival]]] = []
        self._closed = False
        self._reader = asyncio.create_task(self._read())

    async def _read(self) -> None:
        try:
            while True:
                frame = await self.ws.recv()
                at = self._clock()
                try:
                    msg = json.loads(frame)
                except ValueError:
                    continue
                if not isinstance(msg, list):
                    continue
                for i, (pick, fut) in enumerate(self._waiters):
                    if pick(msg):
                        del self._waiters[i]
                        if not fut.done():
                            fut.set_result((msg, at))
                        break
        except Exception as exc:  # noqa: BLE001 - a closed or broken socket ends every wait
            logger.debug("race socket closed: %s", exc.__class__.__name__)
        finally:
            self._closed = True
            for _, fut in self._waiters:
                if not fut.done():
                    fut.set_result((None, self._clock()))
            self._waiters.clear()

    def expect(self, pick: Pick) -> asyncio.Future[Arrival]:
        """Register before sending, so a fast answer is never missed."""
        fut: asyncio.Future[Arrival] = asyncio.get_running_loop().create_future()
        if self._closed:
            fut.set_result((None, self._clock()))
        else:
            self._waiters.append((pick, fut))
        return fut

    async def wait(self, fut: asyncio.Future[Arrival], timeout: float) -> Arrival:
        try:
            return await asyncio.wait_for(asyncio.shield(fut), max(0.0, timeout))
        except TimeoutError:
            self.forget(fut)
            return None, self._clock()

    def forget(self, fut: asyncio.Future[Arrival]) -> None:
        self._waiters = [w for w in self._waiters if w[1] is not fut]

    async def send(self, msg: list[Any]) -> bool:
        try:
            await self.ws.send(json.dumps(msg, separators=(",", ":")))
            return True
        except Exception:  # noqa: BLE001 - a send on a dead socket is a miss, not a crash
            return False

    async def close(self) -> None:
        self._reader.cancel()
        with contextlib.suppress(Exception):
            await self.ws.close()


@dataclass
class _Prepared:
    lane: Lane
    subscriber: _Link | None = None
    publisher: _Link | None = None
    sub: str = ""
    ready: bool = False

    async def close(self) -> None:
        if self.ready and self.subscriber:
            await self.subscriber.send(["CLOSE", self.sub])
        for link in (self.subscriber, self.publisher):
            if link:
                await link.close()


class Race:
    """One warm race over the given connector, clock and timeouts."""

    def __init__(
        self,
        *,
        connector: Connector = websocket_connector,
        clock: Clock = time.perf_counter,
        timeout: float = PING_TIMEOUT_SECONDS,
        deadline_seconds: float = RACE_DEADLINE_SECONDS,
    ) -> None:
        self._connector = connector
        self._clock = clock
        self._timeout = timeout
        self._deadline_seconds = deadline_seconds

    async def _open(self, url: str) -> _Link | None:
        try:
            ws = await asyncio.wait_for(self._connector(url, self._timeout), self._timeout)
        except Exception:  # noqa: BLE001 - any failure to open is "could not connect"
            return None
        return _Link(ws, self._clock)

    async def _prepare(self, url: str, events: Sequence[dict[str, Any]]) -> _Prepared:
        """Connect both sockets and subscribe (REQ -> EOSE). Nothing here is scored."""
        p = _Prepared(Lane(url))
        t0 = self._clock()
        p.subscriber, p.publisher = await asyncio.gather(self._open(url), self._open(url))
        if not p.subscriber or not p.publisher:
            p.lane.error = "could not connect"
            return p
        p.lane.connect_ms = _ms(self._clock() - t0)
        p.sub = f"race-{uuid.uuid4().hex[:8]}"
        sub = p.sub
        start = self._clock()
        eose = p.subscriber.expect(lambda m: len(m) > 1 and m[0] in ("EOSE", "CLOSED") and m[1] == sub)
        await p.subscriber.send(["REQ", sub, subscriber_filter(events)])
        msg, at = await p.subscriber.wait(eose, self._timeout)
        if msg and msg[0] == "EOSE":
            p.lane.read_ms = _ms(at - start)
            p.ready = True
        else:
            p.lane.error = f"subscription closed: {msg[2] if len(msg) > 2 else ''}" if msg else "no EOSE"
        return p

    async def _ping(self, p: _Prepared, event: dict[str, Any], n: int, timeout: float) -> Ping:
        """Publish, wait for OK, then for the subscriber's copy."""
        assert p.subscriber and p.publisher
        sub, event_id = p.sub, event["id"]
        sent = self._clock()
        ok_f = p.publisher.expect(lambda m: len(m) > 2 and m[0] == "OK" and m[1] == event_id)
        back_f = p.subscriber.expect(
            lambda m: len(m) > 2 and m[0] == "EVENT" and m[1] == sub and isinstance(m[2], dict) and m[2].get("id") == event_id
        )
        await p.publisher.send(["EVENT", event])
        ok, ok_at = await p.publisher.wait(ok_f, timeout)
        accepted = ok is not None and ok[2] is True
        back: list[Any] | None = None
        back_at = ok_at
        if accepted:
            back, back_at = await p.subscriber.wait(back_f, timeout - (self._clock() - sent))
        else:
            # A refused event is never delivered; don't sit out the timeout for it.
            p.subscriber.forget(back_f)
        return Ping(
            n=n,
            write_ms=_ms(ok_at - sent) if ok else None,
            deliver_ms=_ms(back_at - sent) if back else None,
            ok=accepted and back is not None,
            message=(str(ok[3]) if len(ok) > 3 else "") if ok else "no OK",
        )

    async def _run(self, p: _Prepared, events: Sequence[dict[str, Any]], warmup: dict[str, Any], deadline: float) -> Lane:
        """The warm-up ping (recorded, not scored), then every scored ping in turn on the same sockets."""
        try:
            for n, event in enumerate([warmup, *events]):
                remaining = deadline - self._clock()
                ping = (
                    await self._ping(p, event, n, min(self._timeout, remaining))
                    if remaining > 0
                    else Ping(n, None, None, False, "race deadline")
                )
                if n == 0:
                    p.lane.warmup = ping
                else:
                    p.lane.pings.append(ping)
        finally:
            await p.close()
        return p.lane

    async def run(self, urls: Sequence[str], events: Sequence[dict[str, Any]], warmup: dict[str, Any]) -> list[Lane]:
        """Prepare every lane, then start every ready lane together; the rest did not start."""
        prepared = await asyncio.gather(*(self._prepare(url, [*events, warmup]) for url in urls))
        deadline = self._clock() + self._deadline_seconds

        async def lane(p: _Prepared) -> Lane:
            if p.ready:
                return await self._run(p, events, warmup, deadline)
            await p.close()
            p.lane.not_started = True
            return p.lane

        return list(await asyncio.gather(*(lane(p) for p in prepared)))


# ---------------------------------------------------------------------------
# Rate limits
# ---------------------------------------------------------------------------


class RaceLimiter:
    """Races per caller and in all per rolling hour, and races at once, in this process."""

    def __init__(
        self,
        *,
        per_caller: int = RACES_PER_CALLER_PER_HOUR,
        per_window: int = RACES_PER_HOUR,
        concurrent: int = CONCURRENT_RACES,
        window: float = LIMIT_WINDOW_SECONDS,
        clock: Clock = time.monotonic,
    ) -> None:
        self._per_caller = per_caller
        self._per_window = per_window
        self._concurrent = concurrent
        self._window = window
        self._clock = clock
        self._callers: dict[str, deque[float]] = {}
        self._all: deque[float] = deque()
        self._running = 0

    def _trim(self, q: deque[float], now: float) -> None:
        while q and q[0] <= now - self._window:
            q.popleft()

    def try_start(self, caller: str) -> dict[str, Any] | None:
        """None when the race may start (and is counted); otherwise the refusal to return."""
        now = self._clock()
        self._trim(self._all, now)
        for key in list(self._callers):
            self._trim(self._callers[key], now)
            if not self._callers[key]:
                del self._callers[key]
        mine = self._callers.get(caller, deque())
        if self._running >= self._concurrent:
            return _limited(f"{self._concurrent} races are already running; try again shortly", BUSY_RETRY_SECONDS)
        if len(mine) >= self._per_caller:
            return _limited(f"at most {self._per_caller} races per hour per npub", mine[0] + self._window - now)
        if len(self._all) >= self._per_window:
            return _limited(f"at most {self._per_window} races per hour in all", self._all[0] + self._window - now)
        mine.append(now)
        self._callers[caller] = mine
        self._all.append(now)
        self._running += 1
        return None

    def finish(self) -> None:
        self._running = max(0, self._running - 1)


def _limited(reason: str, retry_after: float) -> dict[str, Any]:
    return {
        "success": False,
        "error_code": "race_rate_limited",
        "error": f"rate limited: {reason}",
        "retry_after_seconds": max(1, math.ceil(retry_after)),
    }
