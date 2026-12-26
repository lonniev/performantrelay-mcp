"""Server wiring: slug prefix, tool catalog, schemas, and imports without an nsec."""

from __future__ import annotations

import subprocess
import sys

from performantrelay_mcp import server

EXPECTED_DOMAIN_TOOLS = {
    "performantrelay_purchase_relay_usage",
    "performantrelay_register_relay_pubkey",
    "performantrelay_unregister_relay_pubkey",
    "performantrelay_check_relay_status",
    "performantrelay_get_relay_metrics",
    "performantrelay_revoke_relay_access",
}


def _schema(tool):
    schema = tool.parameters if hasattr(tool, "parameters") else tool.inputSchema
    return schema.get("properties", schema)


async def test_domain_and_standard_tools_carry_the_prefix():
    names = {t.name for t in await server.mcp.list_tools()}
    assert EXPECTED_DOMAIN_TOOLS <= names
    assert {"performantrelay_check_balance", "performantrelay_purchase_credits",
            "performantrelay_request_npub_proof"} <= names


async def test_core_operator_tools_are_present():
    from tollbooth import async_validate_operator_tools

    missing = await async_validate_operator_tools(server.mcp, "performantrelay")
    assert {"check_balance", "purchase_credits", "check_payment", "request_npub_proof",
            "receive_npub_proof", "service_status"}.isdisjoint(missing)


async def test_purchase_takes_only_sats_and_npub():
    tools = {t.name: t for t in await server.mcp.list_tools()}
    props = _schema(tools["performantrelay_purchase_relay_usage"])
    assert set(props) == {"sats", "npub"}
    assert "join_relay_with_cap" not in (tools["performantrelay_purchase_relay_usage"].description or "")


async def test_metrics_take_no_arguments():
    tools = {t.name: t for t in await server.mcp.list_tools()}
    assert _schema(tools["performantrelay_get_relay_metrics"]) == {}


async def test_register_takes_a_pubkey_and_a_proof_event():
    tools = {t.name: t for t in await server.mcp.list_tools()}
    props = _schema(tools["performantrelay_register_relay_pubkey"])
    assert {"pubkey", "proof_event", "npub"} == set(props)
    assert "27240" in (tools["performantrelay_register_relay_pubkey"].description or "")


def test_holder_auth_provider_is_installed():
    from tollbooth.holder_auth import HolderAuthProvider

    assert server.runtime.holder_auth_enabled is True
    assert isinstance(server.mcp.auth, HolderAuthProvider)


def test_package_imports_without_nsec():
    result = subprocess.run(
        [sys.executable, "-c", "from performantrelay_mcp.server import mcp; print(mcp.name)"],
        check=False, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "performantrelay-mcp" in result.stdout
