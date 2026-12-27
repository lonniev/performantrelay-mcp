"""Settings for the PerformantRelay MCP.

One env var boots the service: TOLLBOOTH_NOSTR_OPERATOR_NSEC. The same key
signs every NIP-98 management call to the relay, so the relay trusts this
operator by its public key alone. There is no shared secret.
"""

from __future__ import annotations

from pydantic_settings import BaseSettings

DEFAULT_RELAY_URL = "wss://performant.tollbooth-dpyc.org"


class Settings(BaseSettings):
    """Environment-driven configuration."""

    tollbooth_nostr_operator_nsec: str | None = None
    tollbooth_nostr_relays: str | None = None

    # The data plane this service funds and manages.
    performant_relay_url: str = DEFAULT_RELAY_URL
    relay_call_timeout_seconds: float = 8.0
    relay_call_attempts: int = 3

    # Where official Speedometer races run from: this service's host. Shown with every
    # leaderboard row, so set it when the service moves.
    race_vantage: str = "AWS us-east-1 (Virginia)"

    model_config = {"env_prefix": "", "env_file": ".env"}


_settings: Settings | None = None


def get_settings() -> Settings:
    """Return the cached Settings singleton."""
    global _settings
    if _settings is None:
        _settings = Settings()
    return _settings
