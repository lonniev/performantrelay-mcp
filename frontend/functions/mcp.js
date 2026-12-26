// Cloudflare Pages Function: /mcp → the PerformantRelay operator on Horizon.
import { makeMcpProxy } from "@tollbooth-dpyc/web/pages-proxy";

export const onRequest = makeMcpProxy("https://performantrelay-mcp.fastmcp.app/mcp");
