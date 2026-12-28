"""Test identities, signed proofs, and an in-process NIP-86 relay."""

from __future__ import annotations

import base64
import hashlib
import json
import time
from dataclasses import dataclass, field
from typing import Any

import httpx
from pynostr.event import Event
from pynostr.key import PrivateKey

from performantrelay_mcp.key_proof import PROOF_CONTENT, PROOF_KIND, event_id
from performantrelay_mcp.performant_relay_client import PerformantRelayClient

RELAY_URL = "wss://performant.tollbooth-dpyc.org"
HTTP_URL = "https://performant.tollbooth-dpyc.org/"


def new_key() -> PrivateKey:
    return PrivateKey()


def npub_of(key: PrivateKey) -> str:
    return key.public_key.bech32()


def sign_proof(
    child: PrivateKey,
    patron_hex: str,
    *,
    created_at: int | None = None,
    relay: str = RELAY_URL,
    kind: int = PROOF_KIND,
    content: str = PROOF_CONTENT,
) -> dict[str, Any]:
    event = Event(
        pubkey=child.public_key.hex(),
        kind=kind,
        content=content,
        created_at=int(time.time()) if created_at is None else created_at,
        tags=[["p", patron_hex], ["relay", relay]],
    )
    event.sign(child.hex())
    data = event.to_dict()
    assert data["id"] == event_id(data)
    return data


def decode_nip98(header: str) -> dict[str, Any]:
    assert header.startswith("Nostr ")
    return json.loads(base64.b64decode(header[len("Nostr "):]))


@dataclass
class FakeRelay:
    """The NIP-86 surface of lonniev/performant-relay, served over httpx.MockTransport.

    Verifies every NIP-98 header the way the Worker does (kind, signature,
    operator pubkey, u, method, payload) before dispatching.
    """

    operator_hex: str
    msats_per_event: int = 10
    accounts: dict[str, dict[str, Any]] = field(default_factory=dict)
    grants: dict[str, tuple[str, int]] = field(default_factory=dict)
    children: dict[str, str] = field(default_factory=dict)
    pending: dict[str, int] = field(default_factory=dict)
    calls: list[tuple[str, list[Any]]] = field(default_factory=list)
    # The Speedometer leaderboard rows leaderboard_top/leaderboard_submit answer with (the Worker owns the rules).
    board: list[dict[str, Any]] = field(default_factory=list)
    leaderboard_error: str | None = None
    latest_race: dict[str, Any] | None = None
    auth_events: list[dict[str, Any]] = field(default_factory=list)
    # Failure injection: per method, a queue of "drop_before", "drop_after" or an HTTP status.
    faults: dict[str, list[Any]] = field(default_factory=dict)

    def client(self, operator_privkey: str, *, attempts: int = 3) -> PerformantRelayClient:
        async def no_sleep(_: float) -> None:
            return None

        return PerformantRelayClient(
            RELAY_URL, operator_privkey, attempts=attempts,
            transport=httpx.MockTransport(self.handle), sleep=no_sleep,
        )

    def handle(self, request: httpx.Request) -> httpx.Response:
        body = request.content
        auth = decode_nip98(request.headers["Authorization"])
        self.auth_events.append(auth)
        tags = {t[0]: t[1] for t in auth["tags"]}
        event = Event.from_dict(auth)
        given_id = auth["id"]
        if auth["kind"] != 27235 or not event.verify() or event.id != given_id:
            return httpx.Response(401, json={"error": "invalid NIP-98 signature"})
        if auth["pubkey"] != self.operator_hex:
            return httpx.Response(403, json={"error": "forbidden"})
        if tags.get("u") != str(request.url) or tags.get("method") != request.method:
            return httpx.Response(401, json={"error": "NIP-98 u/method mismatch"})
        if tags.get("payload") != hashlib.sha256(body).hexdigest():
            return httpx.Response(401, json={"error": "NIP-98 payload mismatch"})
        call = json.loads(body)
        method, params = call["method"], call["params"]
        self.calls.append((method, params))
        fault = self.faults.get(method, []).pop(0) if self.faults.get(method) else None
        if fault == "drop_before":
            raise httpx.ConnectError("connection reset", request=request)
        if isinstance(fault, int):
            return httpx.Response(fault, json={"error": "upstream trouble"})
        out = self.dispatch(method, params)
        if fault == "drop_after":
            raise httpx.ReadError("response lost", request=request)
        return httpx.Response(200, json=out)

    def dispatch(self, method: str, params: list[Any]) -> dict[str, Any]:
        now = int(time.time())
        if method == "credit_account":
            patron, sats, grant = params[0], params[1], params[2]
            if grant in self.grants:
                if self.grants[grant] != (patron, sats):
                    return {"error": "grant_id already used with different parameters"}
                return {"result": {"duplicate": True, "account": self.accounts[patron]}}
            self.grants[grant] = (patron, sats)
            acct = self.accounts.setdefault(patron, {
                "pubkey": patron, "balance_msats": 0, "cap_sats": 0, "expires_at": None,
                "revoked": 0, "events_billed": 0, "updated_at": now,
            })
            acct["balance_msats"] += sats * 1000
            acct["cap_sats"] += sats
            acct["revoked"] = 0
            return {"result": {"duplicate": False, "account": acct}}
        if method == "revoke_account":
            acct = self.accounts.get(params[0])
            if acct:
                acct["revoked"] = 1
            return {"result": {"revoked": acct is not None}}
        if method == "register_child_key":
            child, patron = params
            if patron not in self.accounts:
                return {"error": "patron account not found"}
            self.children[child] = patron
            return {"result": {"registered": True, "child_pubkey": child, "patron_pubkey": patron}}
        if method == "unregister_child_key":
            return {"result": {"unregistered": self.children.pop(params[0], None) is not None}}
        if method == "account_status":
            key = params[0]
            patron = self.children.get(key, key)
            acct = self.accounts.get(patron)
            if acct is None:
                return {"result": {"found": False, "pubkey": key}}
            return {"result": {
                "found": True, "pubkey": key, "patron_pubkey": patron, "is_child_key": key in self.children,
                "balance_msats": acct["balance_msats"], "pending_events": self.pending.get(patron, 0),
                "cap_sats": acct["cap_sats"], "expires_at": acct["expires_at"], "expired": False,
                "revoked": acct["revoked"] == 1, "events_billed": acct["events_billed"],
                "child_keys": sorted(c for c, p in self.children.items() if p == patron),
                "updated_at": acct["updated_at"],
            }}
        if method == "relay_metrics":
            return {"result": {
                "started_at": now - 3600, "uptime_seconds": 3600, "active_sockets": 4,
                "accept_latency": {"samples": 120, "p50_ms": 3.4, "p95_ms": 11.2},
                "events": {"accepted": 900, "billed": 700, "inbound_unbilled": 150, "rejected": 50},
                "msats_per_event": self.msats_per_event, "pending_unflushed_events": sum(self.pending.values()),
                "accounts": len(self.accounts), "events_billed_flushed": 650,
                "outstanding_balance_msats": 0, "stored_events": 321,
            }}
        if method == "leaderboard_top":
            return {"result": {"board": self.board, "latest_race": self.latest_race}}
        if method == "leaderboard_submit":
            if self.leaderboard_error:
                return {"error": self.leaderboard_error}
            submitter, results = params[0], params[1]
            if len(params) > 2 and params[2] is not None:
                self.latest_race = params[2]
            ranked = {}
            for r in results:
                row = {"relay_url": r["relay_url"], "p50_ms": sorted(r["deliver_ms"])[(len(r["deliver_ms"]) + 1) // 2 - 1],
                       "pings": r["attempted"], "submitter_pubkey": submitter, "recorded_at": now}
                self.board = sorted([b for b in self.board if b["relay_url"] != row["relay_url"]] + [row], key=lambda b: b["p50_ms"])[:5]
                ranked[row["relay_url"]] = next((i + 1 for i, b in enumerate(self.board) if b is row), None)
            self.board = [{**b, "rank": i + 1} for i, b in enumerate(self.board)]
            return {"result": {"board": self.board, "ranked": ranked}}
        return {"error": f"unsupported method: {method}"}


class FakeNostrRelay:
    """A NIP-01 relay in-process: REQ -> EOSE, EVENT -> OK and delivery to matching subscriptions.

    Delays are in seconds. ``refuse`` answers OK false; ``drop`` accepts but never delivers;
    ``no_eose`` never ends a subscription's stored events; ``down`` refuses connections.
    """

    def __init__(self, url: str, *, open_delay: float = 0.0, eose_delay: float = 0.0, ok_delay: float = 0.0,
                 deliver_delay: float = 0.0, refuse: bool = False, drop: bool = False,
                 no_eose: bool = False, down: bool = False) -> None:
        self.url = url
        self.open_delay, self.eose_delay, self.ok_delay, self.deliver_delay = open_delay, eose_delay, ok_delay, deliver_delay
        self.refuse, self.drop, self.no_eose, self.down = refuse, drop, no_eose, down
        self.subs: list[tuple[FakeSocket, str, dict[str, Any]]] = []
        self.received: list[tuple[float, dict[str, Any]]] = []
        self.eose_sent: list[float] = []
        self.sockets: list[FakeSocket] = []

    @staticmethod
    def matches(event: dict[str, Any], flt: dict[str, Any]) -> bool:
        if "kinds" in flt and event["kind"] not in flt["kinds"]:
            return False
        if "authors" in flt and event["pubkey"] not in flt["authors"]:
            return False
        if "since" in flt and event["created_at"] < flt["since"]:
            return False
        for key, values in flt.items():
            if key.startswith("#") and not any(t[0] == key[1:] and t[1] in values for t in event["tags"]):
                return False
        return True

    async def handle(self, sock: FakeSocket, msg: list[Any]) -> None:
        import asyncio

        if msg[0] == "REQ":
            self.subs.append((sock, msg[1], msg[2]))
            if not self.no_eose:
                await asyncio.sleep(self.eose_delay)
                self.eose_sent.append(asyncio.get_running_loop().time())
                sock.push(["EOSE", msg[1]])
        elif msg[0] == "CLOSE":
            self.subs = [s for s in self.subs if s[1] != msg[1]]
        elif msg[0] == "EVENT":
            event = msg[1]
            self.received.append((asyncio.get_running_loop().time(), event))
            await asyncio.sleep(self.ok_delay)
            sock.push(["OK", event["id"], not self.refuse, "blocked: no" if self.refuse else ""])
            if self.refuse or self.drop:
                return
            await asyncio.sleep(self.deliver_delay)
            for other, sub, flt in list(self.subs):
                if self.matches(event, flt):
                    other.push(["EVENT", sub, event])


class FakeSocket:
    def __init__(self, relay: FakeNostrRelay) -> None:
        import asyncio

        self.relay = relay
        self.inbox: asyncio.Queue[str | None] = asyncio.Queue()
        self.closed = False
        self.sent: list[list[Any]] = []

    def push(self, msg: list[Any]) -> None:
        if not self.closed:
            self.inbox.put_nowait(json.dumps(msg))

    async def send(self, message: str) -> None:
        import asyncio

        if self.closed:
            raise ConnectionError("closed")
        msg = json.loads(message)
        self.sent.append(msg)
        asyncio.get_running_loop().create_task(self.relay.handle(self, msg))

    async def recv(self) -> str:
        frame = await self.inbox.get()
        if frame is None:
            raise ConnectionError("closed")
        return frame

    async def close(self) -> None:
        self.closed = True
        self.inbox.put_nowait(None)


class FakeNetwork:
    """A connector over FakeNostrRelays, by URL."""

    def __init__(self, *relays: FakeNostrRelay) -> None:
        self.relays = {r.url: r for r in relays}

    async def connect(self, url: str, timeout: float) -> FakeSocket:
        import asyncio

        relay = self.relays[url]
        await asyncio.sleep(relay.open_delay)
        if relay.down:
            raise ConnectionRefusedError(url)
        sock = FakeSocket(relay)
        relay.sockets.append(sock)
        return sock
