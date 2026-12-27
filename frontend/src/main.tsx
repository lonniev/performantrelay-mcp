import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { bootstrapTheme, captureGlobalErrors, configureDebugLog, configureTollbooth } from "@tollbooth-dpyc/web";
import { ErrorBoundary } from "@tollbooth-dpyc/web/react";
import App from "./App.tsx";
import { registerPerformantRelay } from "./i18n/index.ts";
import "./index.css";

configureTollbooth({
  slug: "performantrelay",
  appName: "PerformantRelay",
  mcpUrl: (import.meta.env.VITE_MCP_URL as string) || "/mcp",
  operatorUrl: "https://performantrelay-mcp.fastmcp.app",
  quietTools: [
    "check_relay_status",
    "get_relay_metrics",
    "discover_public_relays",
    "get_race_leaderboard",
    "session_status",
    "check_balance",
  ],
  // Public, and take no npub: without this the client adds npub and the tool refuses it.
  extraBootstrapTools: ["get_relay_metrics", "discover_public_relays", "get_race_leaderboard"],
});

configureDebugLog({ persist: true });
captureGlobalErrors();
bootstrapTheme("system");
void registerPerformantRelay();

const crash = {
  root: "flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center",
  title: "text-xl font-semibold",
  message: "max-w-md text-sm text-[var(--tb-muted)]",
  detail: "max-h-48 w-full max-w-md overflow-auto rounded-lg bg-[var(--tb-surface-2)] p-3 text-left font-mono text-xs",
  actions: "flex flex-wrap justify-center gap-2",
  chip: "chip",
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary classNames={crash}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
