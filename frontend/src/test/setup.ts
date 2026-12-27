import "@testing-library/jest-dom/vitest";
import { configureTollbooth } from "@tollbooth-dpyc/web";

/**
 * Node 25+ defines a global `localStorage` that is unavailable without
 * --localstorage-file, and it shadows happy-dom's. Give tests a working one.
 */
if (!globalThis.localStorage) {
  const items = new Map<string, string>();
  const memory: Storage = {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
  Object.defineProperty(globalThis, "localStorage", { value: memory, configurable: true });
}

configureTollbooth({
  slug: "performantrelay",
  appName: "PerformantRelay",
  mcpUrl: "/mcp",
  operatorUrl: "https://performantrelay-mcp.fastmcp.app",
});
