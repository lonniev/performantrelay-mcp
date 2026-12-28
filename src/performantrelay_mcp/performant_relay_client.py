"""NIP-86 management client for the PerformantRelay data plane, signed with NIP-98.

Adapted from eXcalibur's NIP-86 client. Each call is a JSON-RPC POST to the
relay's HTTPS origin, carrying an ``Authorization: Nostr`` kind-27235 event
signed with the operator key this service already runs with
(``TOLLBOOTH_NOSTR_OPERATOR_NSEC``). The relay accepts only its configured
``OPERATOR_PUBKEY``, so no new secret is involved.

Every method the relay exposes is idempotent (``credit_account`` by its
``grant_id``), so transport failures and 5xx answers are retried with the
same parameters and a freshly signed header.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import time
from collections.abc import Awaitable, Callable
from typing import Any

import httpx

from performantrelay_mcp.errors import RelayRefused, RelayUnavailable

NIP86_CONTENT_TYPE = "application/nostr+json+rpc"
NIP98_KIND = 27235


def relay_http_url(wss_url: str) -> str:
    """wss://relay.example -> https://relay.example/ (ws:// -> http://)."""
    url = wss_url.strip()
    if url.startswith("wss://"):
        url = "https://" + url[len("wss://"):]
    elif url.startswith("ws://"):
        url = "http://" + url[len("ws://"):]
    elif not url.startswith(("https://", "http://")):
        raise ValueError(f"not a relay URL: {wss_url}")
    return url.rstrip("/") + "/"


def private_key(privkey: str) -> Any:
    """A pynostr PrivateKey from an nsec or 64-char hex key."""
    from pynostr.key import PrivateKey  # type: ignore[import-untyped]

    if privkey.startswith("nsec1"):
        return PrivateKey.from_nsec(privkey)
    return PrivateKey(bytes.fromhex(privkey))


def build_nip98_auth(
    privkey: str,
    url: str,
    method: str,
    body: bytes,
    *,
    created_at: int | None = None,
) -> str:
    """The Authorization header value that authorizes exactly this request.

    The kind-27235 event carries the absolute URL (``u``), the HTTP method,
    and the lowercase hex SHA-256 of the body (``payload``).
    """
    from pynostr.event import Event  # type: ignore[import-untyped]

    pk = private_key(privkey)
    event = Event(
        pubkey=pk.public_key.hex(),
        kind=NIP98_KIND,
        content="",
        created_at=int(time.time()) if created_at is None else created_at,
        tags=[
            ["u", url],
            ["method", method.upper()],
            ["payload", hashlib.sha256(body).hexdigest()],
        ],
    )
    event.sign(pk.hex())
    return "Nostr " + base64.b64encode(json.dumps(event.to_dict()).encode()).decode()


class PerformantRelayClient:
    """Operator-signed NIP-86 calls to one PerformantRelay."""

    def __init__(
        self,
        relay_url: str,
        privkey: str,
        *,
        timeout: float = 8.0,
        attempts: int = 3,
        transport: httpx.AsyncBaseTransport | None = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self.relay_url = relay_url
        self.http_url = relay_http_url(relay_url)
        self._privkey = privkey
        self._timeout = timeout
        self._attempts = max(1, attempts)
        self._transport = transport
        self._sleep = sleep

    async def call(self, method: str, params: list[Any]) -> Any:
        """POST one call and return its ``result``.

        Raises RelayRefused when the relay answers with an error, and
        RelayUnavailable when every attempt failed in transport or with 5xx.
        """
        body = json.dumps({"method": method, "params": params}, separators=(",", ":")).encode()
        last = ""
        async with httpx.AsyncClient(timeout=self._timeout, transport=self._transport) as client:
            for attempt in range(self._attempts):
                if attempt:
                    await self._sleep(0.25 * 2 ** (attempt - 1))
                headers = {
                    "Accept": NIP86_CONTENT_TYPE,
                    "Content-Type": NIP86_CONTENT_TYPE,
                    "Authorization": build_nip98_auth(self._privkey, self.http_url, "POST", body),
                }
                try:
                    resp = await client.post(self.http_url, content=body, headers=headers)
                except httpx.TransportError as exc:
                    last = str(exc) or exc.__class__.__name__
                    continue
                if resp.status_code >= 500:
                    last = f"HTTP {resp.status_code}: {_error_text(resp)}"
                    continue
                return _result(method, resp)
        raise RelayUnavailable(f"PerformantRelay did not answer {method} after {self._attempts} attempts ({last})")

    async def credit_account(self, patron_hex: str, sats: int, grant_id: str) -> dict[str, Any]:
        return await self.call("credit_account", [patron_hex, sats, grant_id])

    async def revoke_account(self, patron_hex: str) -> dict[str, Any]:
        return await self.call("revoke_account", [patron_hex])

    async def register_child_key(self, child_hex: str, patron_hex: str) -> dict[str, Any]:
        return await self.call("register_child_key", [child_hex, patron_hex])

    async def unregister_child_key(self, child_hex: str) -> dict[str, Any]:
        return await self.call("unregister_child_key", [child_hex])

    async def account_status(self, pubkey_hex: str) -> dict[str, Any]:
        return await self.call("account_status", [pubkey_hex])

    async def relay_metrics(self) -> dict[str, Any]:
        return await self.call("relay_metrics", [])

    async def leaderboard_submit(
        self, submitter_hex: str, results: list[Any], snapshot: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        """Record eligible results; with ``snapshot``, the relay also keeps the race as its latest race."""
        params: list[Any] = [submitter_hex, results]
        if snapshot is not None:
            params.append(snapshot)
        return await self.call("leaderboard_submit", params)

    async def leaderboard_top(self) -> dict[str, Any]:
        return await self.call("leaderboard_top", [])


def _error_text(resp: httpx.Response) -> str:
    try:
        return str(resp.json().get("error") or "")
    except Exception:  # noqa: BLE001 - a non-JSON error page
        return resp.text[:200]


def _result(method: str, resp: httpx.Response) -> Any:
    try:
        data = resp.json()
    except ValueError as exc:
        raise RelayUnavailable(f"PerformantRelay sent a non-JSON answer to {method}") from exc
    if not isinstance(data, dict):
        raise RelayUnavailable(f"PerformantRelay sent a malformed answer to {method}")
    if data.get("error") or resp.status_code // 100 != 2:
        raise RelayRefused(f"PerformantRelay refused {method}: {data.get('error') or f'HTTP {resp.status_code}'}")
    return data.get("result")


_client: PerformantRelayClient | None = None


def configure_client(client: PerformantRelayClient | None) -> None:
    """Install a client (tests) or clear the cached one."""
    global _client
    _client = client


def get_client(operator_key: Callable[[], str | None]) -> PerformantRelayClient:
    """The process-wide client, signing with the operator's Nostr key.

    ``operator_key`` is read only when the client is first built.
    """
    global _client
    if _client is None:
        from performantrelay_mcp.config import get_settings

        try:
            operator_privkey = operator_key()
        except RuntimeError:
            operator_privkey = None
        if not operator_privkey:
            raise RelayUnavailable("the operator Nostr key is not configured, so the relay cannot be managed")
        settings = get_settings()
        _client = PerformantRelayClient(
            settings.performant_relay_url,
            operator_privkey,
            timeout=settings.relay_call_timeout_seconds,
            attempts=settings.relay_call_attempts,
        )
    return _client
