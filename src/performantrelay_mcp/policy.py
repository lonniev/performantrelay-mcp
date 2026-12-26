"""What the relay carries and keeps, as the console and agents read it.

Mirrors ``PROTOCOL_KINDS`` and the retention defaults in
lonniev/performant-relay ``src/config.ts``.
"""

from __future__ import annotations

from typing import Any

PROTOCOL_POLICY: tuple[dict[str, Any], ...] = (
    {"kinds": "23194, 23195, 13194", "protocol": "NIP-47 Nostr Wallet Connect", "stored": "13194 newest only", "retention": "23194/23195 never stored; 13194 30 days"},
    {"kinds": "24133", "protocol": "NIP-46 remote signing", "stored": "never", "retention": "live only"},
    {"kinds": "1059", "protocol": "NIP-59 gift wrap / Secure Courier", "stored": "yes", "retention": "7 days"},
    {"kinds": "5000–7000", "protocol": "NIP-90 data vending machines", "stored": "yes", "retention": "1 day"},
    {"kinds": "5", "protocol": "NIP-09 deletion", "stored": "yes", "retention": "7 days"},
)
