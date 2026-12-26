import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { agentGuide } from "@tollbooth-dpyc/web/agent-guide";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

function resolveCommit(): string {
  if (process.env.CF_PAGES_COMMIT_SHA) return process.env.CF_PAGES_COMMIT_SHA.slice(0, 7);
  if (process.env.COMMIT_SHA) return process.env.COMMIT_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "dev";
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    agentGuide({
      name: "PerformantRelay",
      summary:
        "A managed, zero-spam Nostr protocol bus at wss://performant.tollbooth-dpyc.org for NIP-47, NIP-46, NIP-59 and NIP-90 traffic. Patrons prepay relay usage in sats; events their keys sign are billed per event.",
      site: "https://performantrelay.tollbooth-dpyc.com",
      mcpUrl: "https://performantrelay-mcp.fastmcp.app/mcp",
      toolPrefix: "performantrelay",
      source: "https://github.com/lonniev/performantrelay-mcp",
      registryName: "com.tollbooth-dpyc/performantrelay-mcp",
      body: "agent-guide.md",
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_COMMIT__: JSON.stringify(resolveCommit()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  server: {
    proxy: {
      "/mcp": {
        target: "https://performantrelay-mcp.fastmcp.app",
        changeOrigin: true,
        configure: (proxy) =>
          proxy.on("proxyReq", (req) => {
            if (!req.getHeader("authorization")) req.setHeader("authorization", "Bearer anonymous");
          }),
      },
    },
  },
  preview: {
    proxy: {
      "/mcp": {
        target: "https://performantrelay-mcp.fastmcp.app",
        changeOrigin: true,
        configure: (proxy) =>
          proxy.on("proxyReq", (req) => {
            if (!req.getHeader("authorization")) req.setHeader("authorization", "Bearer anonymous");
          }),
      },
    },
  },
  build: { outDir: "dist" },
});
