"""Proof that a signing key agrees to be billed to a patron's relay account.

A service that signs with its own app, NWC or bot key registers it under the
patron who pays. The key signs a short Nostr event naming that patron:

    kind     27240
    pubkey   the key being registered
    tags     ["p", <patron hex>], ["relay", <relay URL>]
    content  "performantrelay:register"

The proof is accepted only when its id and Schnorr signature are valid, its
pubkey is the key named in the call, its ``p`` tag is the calling patron,
and it was signed in the last ten minutes.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

from performantrelay_mcp.errors import RelayUsageError

PROOF_KIND = 27240
PROOF_CONTENT = "performantrelay:register"
PROOF_MAX_AGE_SECONDS = 600
PROOF_MAX_SKEW_SECONDS = 60


def proof_template(child_hex: str, patron_hex: str, relay_url: str, created_at: int) -> dict[str, Any]:
    """The unsigned event the child key signs."""
    return {
        "pubkey": child_hex,
        "kind": PROOF_KIND,
        "created_at": created_at,
        "tags": [["p", patron_hex], ["relay", relay_url]],
        "content": PROOF_CONTENT,
    }


def event_id(event: dict[str, Any]) -> str:
    """NIP-01 id: sha256 of the canonical serialization."""
    payload = [0, event["pubkey"], event["created_at"], event["kind"], event["tags"], event["content"]]
    return hashlib.sha256(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def _tag(tags: list[Any], name: str) -> str | None:
    for tag in tags:
        if isinstance(tag, list) and len(tag) >= 2 and tag[0] == name and isinstance(tag[1], str):
            return tag[1]
    return None


def verify_key_proof(
    proof: dict[str, Any],
    *,
    child_hex: str,
    patron_hex: str,
    relay_url: str,
    now: int,
) -> None:
    """Raise RelayUsageError unless ``proof`` authorizes this registration."""
    from pynostr.key import PublicKey  # type: ignore[import-untyped]

    if not isinstance(proof, dict):
        raise RelayUsageError("proof_event must be a signed Nostr event object")
    try:
        pubkey, sig, given_id = str(proof["pubkey"]), str(proof["sig"]), str(proof["id"])
        kind, created_at, tags = int(proof["kind"]), int(proof["created_at"]), proof["tags"]
        content = proof["content"]
    except (KeyError, TypeError, ValueError) as exc:
        raise RelayUsageError("proof_event is missing id, pubkey, created_at, kind, tags, content or sig") from exc
    if not isinstance(tags, list) or not isinstance(content, str):
        raise RelayUsageError("proof_event tags must be a list and content a string")
    if kind != PROOF_KIND or content != PROOF_CONTENT:
        raise RelayUsageError(f"proof_event must be kind {PROOF_KIND} with content '{PROOF_CONTENT}'")
    if pubkey.lower() != child_hex:
        raise RelayUsageError("proof_event was signed by a different key than the one being registered")
    if (_tag(tags, "p") or "").lower() != patron_hex:
        raise RelayUsageError("proof_event does not name your npub in its p tag")
    if _tag(tags, "relay") != relay_url:
        raise RelayUsageError(f"proof_event relay tag must be {relay_url}")
    if created_at < now - PROOF_MAX_AGE_SECONDS or created_at > now + PROOF_MAX_SKEW_SECONDS:
        raise RelayUsageError("proof_event is stale; sign a fresh one")
    normalized = {"pubkey": pubkey.lower(), "created_at": created_at, "kind": kind, "tags": tags, "content": content}
    if event_id(normalized) != given_id.lower():
        raise RelayUsageError("proof_event id does not match its contents")
    try:
        valid = PublicKey.from_hex(child_hex).verify(bytes.fromhex(sig), bytes.fromhex(given_id))
    except ValueError:
        valid = False
    if not valid:
        raise RelayUsageError("proof_event signature is invalid")
