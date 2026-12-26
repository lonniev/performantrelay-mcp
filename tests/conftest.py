"""Shared fixtures: an operator key, a patron, and an in-process relay."""

from __future__ import annotations

import pytest

from performantrelay_mcp.performant_relay_client import configure_client
from tests.helpers import FakeRelay, new_key


@pytest.fixture
def operator():
    return new_key()


@pytest.fixture
def patron():
    return new_key()


@pytest.fixture
def relay(operator) -> FakeRelay:
    return FakeRelay(operator_hex=operator.public_key.hex())


@pytest.fixture
def client(relay, operator):
    return relay.client(operator.hex())


@pytest.fixture
def installed_client(client):
    configure_client(client)
    yield client
    configure_client(None)
