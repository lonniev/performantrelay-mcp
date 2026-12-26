"""Child-key proofs: valid, tampered, wrong key, wrong patron, stale."""

from __future__ import annotations

import time

import pytest

from performantrelay_mcp.errors import RelayUsageError
from performantrelay_mcp.key_proof import PROOF_KIND, proof_template, verify_key_proof
from tests.helpers import RELAY_URL, new_key, sign_proof


def _verify(proof, child, patron, now=None):
    verify_key_proof(
        proof, child_hex=child.public_key.hex(), patron_hex=patron.public_key.hex(),
        relay_url=RELAY_URL, now=int(time.time()) if now is None else now,
    )


def test_valid_proof_passes():
    child, patron = new_key(), new_key()
    _verify(sign_proof(child, patron.public_key.hex()), child, patron)


def test_template_matches_what_is_verified():
    child, patron = new_key(), new_key()
    t = proof_template(child.public_key.hex(), patron.public_key.hex(), RELAY_URL, 1_800_000_000)
    assert t["kind"] == PROOF_KIND
    assert t["tags"] == [["p", patron.public_key.hex()], ["relay", RELAY_URL]]


def test_tampered_content_breaks_the_id():
    child, patron = new_key(), new_key()
    proof = sign_proof(child, patron.public_key.hex())
    proof["tags"] = [["p", patron.public_key.hex()], ["relay", RELAY_URL], ["x", "added"]]
    with pytest.raises(RelayUsageError, match="id does not match"):
        _verify(proof, child, patron)


def test_tampered_signature_is_refused():
    child, patron = new_key(), new_key()
    proof = sign_proof(child, patron.public_key.hex())
    proof["sig"] = ("0" if proof["sig"][0] != "0" else "1") + proof["sig"][1:]
    with pytest.raises(RelayUsageError, match="signature is invalid"):
        _verify(proof, child, patron)


def test_proof_from_another_key_is_refused():
    child, other, patron = new_key(), new_key(), new_key()
    with pytest.raises(RelayUsageError, match="different key"):
        _verify(sign_proof(other, patron.public_key.hex()), child, patron)


def test_proof_naming_another_patron_is_refused():
    child, patron, someone = new_key(), new_key(), new_key()
    with pytest.raises(RelayUsageError, match="p tag"):
        _verify(sign_proof(child, someone.public_key.hex()), child, patron)


def test_proof_for_another_relay_is_refused():
    child, patron = new_key(), new_key()
    with pytest.raises(RelayUsageError, match="relay tag"):
        _verify(sign_proof(child, patron.public_key.hex(), relay="wss://relay.damus.io"), child, patron)


def test_stale_and_future_proofs_are_refused():
    child, patron = new_key(), new_key()
    now = int(time.time())
    with pytest.raises(RelayUsageError, match="stale"):
        _verify(sign_proof(child, patron.public_key.hex(), created_at=now - 601), child, patron, now)
    with pytest.raises(RelayUsageError, match="stale"):
        _verify(sign_proof(child, patron.public_key.hex(), created_at=now + 120), child, patron, now)


def test_wrong_kind_or_content_is_refused():
    child, patron = new_key(), new_key()
    with pytest.raises(RelayUsageError, match="kind"):
        _verify(sign_proof(child, patron.public_key.hex(), kind=1), child, patron)
    with pytest.raises(RelayUsageError, match="kind"):
        _verify(sign_proof(child, patron.public_key.hex(), content="hello"), child, patron)


@pytest.mark.parametrize("bad", [None, "event", {}, {"pubkey": "aa"}])
def test_malformed_proofs_are_refused(bad):
    child, patron = new_key(), new_key()
    with pytest.raises(RelayUsageError):
        _verify(bad, child, patron)
