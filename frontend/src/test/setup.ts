import "@testing-library/jest-dom/vitest";
import { configureTollbooth } from "@tollbooth-dpyc/web";

configureTollbooth({
  slug: "performantrelay",
  appName: "PerformantRelay",
  mcpUrl: "/mcp",
  operatorUrl: "https://performantrelay-mcp.fastmcp.app",
});
