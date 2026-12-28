"""Public relays for the Speedometer, discovered from data that already exists.

No hand-kept relay table. The list comes from NIP-66: relay monitors publish a
kind-30166 discovery event per relay they check (its URL in ``d``, open/read
round trips, the NIPs and kinds it takes, and ``R`` requirements such as
``auth`` or ``payment``). A relay a monitor saw in the last day is alive; one
that needs auth or payment, or refuses kind 24133, cannot run the race and is
dropped. When no monitor answers, nostr.watch's public relay list stands in,
and when that fails too, the three relays the Speedometer has verified.

The answer is cached for a few hours, so a page load never waits on monitors.
"""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import statistics
import time
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlsplit

import httpx

#: Relays that carry many NIP-66 monitors' kind-30166 events (each answered live on 2026-12-27).
MONITOR_RELAYS: tuple[str, ...] = ("wss://relay.nostr.watch", "wss://monitorlizard.nostr1.com", "wss://relaypag.es")
NOSTR_WATCH_RELAYS_URL = "https://api.nostr.watch/v2/relays"
#: The Speedometer's verified competitors: the default picks, and the last fallback.
VERIFIED_RELAYS: tuple[str, ...] = ("wss://relay.snort.social", "wss://offchain.pub", "wss://relay.primal.net")
DISCOVERY_KIND = 30166
PROBE_KIND = 24133
FRESH_SECONDS = 86_400
CACHE_TTL_SECONDS = 3 * 3600
MAX_RELAYS = 120
MONITOR_TIMEOUT_SECONDS = 10.0
MAX_EVENTS_PER_MONITOR = 2000
_MAX_URL_LENGTH = 200

Fetcher = Callable[[], Awaitable[Any]]

logger = logging.getLogger(__name__)


def normalize_relay_url(value: Any) -> str | None:
    """wss:// only, lowercase host, no default port, credentials, query, fragment or trailing slash.

    The same canonical form the relay's leaderboard stores, so a relay is one row however it was typed.
    """
    if not isinstance(value, str) or len(value) > _MAX_URL_LENGTH:
        return None
    try:
        parts = urlsplit(value.strip())
        port = parts.port
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    if parts.scheme.lower() != "wss" or not host or parts.username or parts.password or parts.query or parts.fragment:
        return None
    if host.endswith(".onion") or any(c.isspace() for c in host):
        return None
    port_part = f":{port}" if port and port != 443 else ""
    host_part = f"[{host}]" if ":" in host else host
    return f"wss://{host_part}{port_part}{parts.path.rstrip('/')}"


def raceable_host(url: str) -> bool:
    """False for a bare IP: TLS certificates rarely name one, so a browser's wss:// to it fails."""
    host = (urlsplit(url).hostname or "").strip("[]")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return True
    return False


def _tag_values(tags: Iterable[Any], name: str) -> list[str]:
    return [t[1] for t in tags if isinstance(t, list) and len(t) > 1 and t[0] == name and isinstance(t[1], str)]


def _limitation(content: Any) -> dict[str, Any]:
    try:
        info = json.loads(content) if isinstance(content, str) and content else {}
    except ValueError:
        return {}
    limitation = info.get("limitation") if isinstance(info, dict) else None
    return limitation if isinstance(limitation, dict) else {}


def _name(content: Any) -> str:
    try:
        info = json.loads(content) if isinstance(content, str) and content else {}
    except ValueError:
        return ""
    name = info.get("name") if isinstance(info, dict) else None
    return name.strip()[:60] if isinstance(name, str) else ""


def _country(tags: Iterable[Any]) -> str | None:
    """The relay's ISO 3166-1 alpha-2 country, from the monitor's countryCode label, if it has one.

    Monitors put that label on an l tag, and some older events put it on a g tag.
    """
    for t in tags:
        if isinstance(t, list) and len(t) > 2 and t[0] in ("l", "g") and t[2] == "countryCode" and isinstance(t[1], str):
            code = t[1].strip().upper()
            if len(code) == 2 and code.isascii() and code.isalpha():
                return code
    return None


def _cloud(tags: Iterable[Any]) -> str | None:
    """The hosting provider a NIP-66 monitor named in host.isp, if it named one."""
    for t in tags:
        if isinstance(t, list) and len(t) > 2 and t[0] == "l" and t[2] == "host.isp" and isinstance(t[1], str):
            name = " ".join(t[1].split())
            if name:
                return name[:80]
    return None


def race_ready(event: dict[str, Any]) -> bool:
    """False when the monitor says this relay cannot take a browser's kind-24133 pings."""
    tags = event.get("tags") or []
    if {"auth", "payment"} & set(_tag_values(tags, "R")):
        return False
    limitation = _limitation(event.get("content"))
    if limitation.get("auth_required") or limitation.get("payment_required") or limitation.get("restricted_writes"):
        return False
    kinds = _tag_values(tags, "k")
    if f"!{PROBE_KIND}" in kinds:
        return False
    accepted = [k for k in kinds if not k.startswith("!")]
    return not accepted or str(PROBE_KIND) in accepted


@dataclass
class _Seen:
    url: str
    name: str = ""
    monitors: set[str] = field(default_factory=set)
    rtt_open: list[int] = field(default_factory=list)
    country: str | None = None
    cloud: str | None = None
    refused: bool = False


def relays_from_nip66(events: Iterable[dict[str, Any]], *, now: int, exclude: Iterable[str] = ()) -> list[dict[str, Any]]:
    """Fresh, race-ready relays from kind-30166 events, the most-watched and quickest first.

    A relay any monitor reports as needing auth or payment, or refusing kind 24133, is dropped.
    """
    skip = {u for u in (normalize_relay_url(x) for x in exclude) if u}
    seen: dict[str, _Seen] = {}
    for event in events:
        if not isinstance(event, dict) or event.get("kind") != DISCOVERY_KIND:
            continue
        created = event.get("created_at")
        if not isinstance(created, int) or created < now - FRESH_SECONDS:
            continue
        tags = event.get("tags") or []
        urls = _tag_values(tags, "d")
        url = normalize_relay_url(urls[0]) if urls else None
        if not url or url in skip or not raceable_host(url):
            continue
        entry = seen.setdefault(url, _Seen(url))
        if not race_ready(event):
            entry.refused = True
            continue
        entry.monitors.add(str(event.get("pubkey") or ""))
        entry.name = entry.name or _name(event.get("content"))
        entry.country = entry.country or _country(tags)
        entry.cloud = entry.cloud or _cloud(tags)
        for rtt in _tag_values(tags, "rtt-open"):
            if rtt.isdigit():
                entry.rtt_open.append(int(rtt))
    ready = [s for s in seen.values() if not s.refused and s.monitors]
    ready.sort(key=lambda s: (-len(s.monitors), statistics.median(s.rtt_open) if s.rtt_open else 10**6, s.url))
    return [
        {
            "url": s.url,
            "name": s.name,
            "monitors": len(s.monitors),
            "rtt_open_ms": int(statistics.median(s.rtt_open)) if s.rtt_open else None,
            "country": s.country,
            "cloud": s.cloud,
        }
        for s in ready
    ]


def relays_from_nostr_watch(payload: Any, *, exclude: Iterable[str] = ()) -> list[dict[str, Any]]:
    """nostr.watch's relay list: URLs only, no liveness, so it is the fallback, not the source."""
    skip = {u for u in (normalize_relay_url(x) for x in exclude) if u}
    raw = payload.get("relays") if isinstance(payload, dict) else payload
    out: list[dict[str, Any]] = []
    for value in raw if isinstance(raw, list) else []:
        url = normalize_relay_url(value)
        if url and url not in skip and raceable_host(url) and all(r["url"] != url for r in out):
            out.append({"url": url, "name": "", "monitors": 0, "rtt_open_ms": None, "country": None, "cloud": None})
    return out


def with_verified(relays: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The verified competitors first (flagged), then the discovered rest, capped at MAX_RELAYS."""
    by_url = {r["url"]: r for r in relays}
    blank = {"name": "", "monitors": 0, "rtt_open_ms": None, "country": None, "cloud": None}
    head = [{**blank, **by_url.get(u, {}), "url": u, "verified": True} for u in VERIFIED_RELAYS]
    tail = [{**r, "verified": False} for r in relays if r["url"] not in VERIFIED_RELAYS]
    return (head + tail)[:MAX_RELAYS]


async def fetch_monitor_events(monitor: str, *, since: int, timeout: float = MONITOR_TIMEOUT_SECONDS) -> list[dict[str, Any]]:
    """Every kind-30166 event one monitor relay holds from ``since``, up to its EOSE or the timeout."""
    from websockets.asyncio.client import connect

    events: list[dict[str, Any]] = []
    sub = "performantrelay-discovery"
    req = ["REQ", sub, {"kinds": [DISCOVERY_KIND], "since": since, "limit": MAX_EVENTS_PER_MONITOR}]

    async def read() -> None:
        async with connect(monitor, open_timeout=timeout, max_size=2**22) as ws:
            await ws.send(json.dumps(req))
            async for frame in ws:
                msg = json.loads(frame)
                if not isinstance(msg, list) or len(msg) < 2 or msg[1] != sub:
                    continue
                if msg[0] == "EVENT" and len(msg) > 2 and isinstance(msg[2], dict):
                    events.append(msg[2])
                elif msg[0] in ("EOSE", "CLOSED"):
                    return

    try:
        await asyncio.wait_for(read(), timeout)
    except Exception as exc:  # noqa: BLE001 - a monitor that fails or times out just adds what it sent
        logger.info("NIP-66 monitor %s: %s after %d events", monitor, exc.__class__.__name__, len(events))
    return events


async def fetch_nostr_watch(timeout: float = MONITOR_TIMEOUT_SECONDS) -> Any:
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.get(NOSTR_WATCH_RELAYS_URL)
        resp.raise_for_status()
        return resp.json()


class RelayDiscovery:
    """Discovers and caches the Speedometer's public relay list."""

    def __init__(
        self,
        *,
        exclude: Iterable[str] = (),
        monitors: tuple[str, ...] = MONITOR_RELAYS,
        fetch_monitor: Callable[[str, int], Awaitable[list[dict[str, Any]]]] | None = None,
        fetch_watch: Fetcher | None = None,
        clock: Callable[[], float] = time.time,
        ttl: int = CACHE_TTL_SECONDS,
    ) -> None:
        self._exclude = tuple(exclude)
        self._monitors = monitors
        self._fetch_monitor = fetch_monitor or (lambda m, since: fetch_monitor_events(m, since=since))
        self._fetch_watch = fetch_watch or fetch_nostr_watch
        self._clock = clock
        self._ttl = ttl
        self._cached: dict[str, Any] | None = None
        self._lock = asyncio.Lock()

    async def relays(self) -> dict[str, Any]:
        """The cached list, refreshed when older than the TTL."""
        async with self._lock:
            now = int(self._clock())
            if self._cached is None or now - self._cached["fetched_at"] >= self._ttl:
                fresh = await self._discover(now)
                # A failed refresh never replaces a list monitors actually answered with.
                if fresh["source"] != "fallback" or self._cached is None or self._cached["source"] == "fallback":
                    self._cached = fresh
                else:
                    self._cached = {**self._cached, "fetched_at": now}
            return self._cached

    async def _discover(self, now: int) -> dict[str, Any]:
        batches = await asyncio.gather(
            *(self._fetch_monitor(m, now - FRESH_SECONDS) for m in self._monitors), return_exceptions=True,
        )
        answered = [b for b in batches if isinstance(b, list) and b]
        found = relays_from_nip66((e for b in answered for e in b), now=now, exclude=self._exclude)
        source = "nip66"
        if not found:
            try:
                found = relays_from_nostr_watch(await self._fetch_watch(), exclude=self._exclude)
                source = "nostr.watch"
            except Exception:  # noqa: BLE001 - fall through to the verified relays
                found = []
            if not found:
                source = "fallback"
        return {
            "source": source,
            "monitors_answered": len(answered),
            "discovered": len(found),
            "fetched_at": now,
            "relays": with_verified(found),
            # Every relay a monitor placed, not only the 120 the picker lists, so a
            # chosen relay ranked below that cap still has its location on the chiclet.
            "locations": {
                r["url"]: {"country": r.get("country"), "cloud": r.get("cloud")}
                for r in found
                if r.get("country") or r.get("cloud")
            },
        }
