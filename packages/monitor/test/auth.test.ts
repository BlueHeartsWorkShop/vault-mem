import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initVault } from "@blueheartsworkshop/vault-mem-core";
import { startMonitorWebServer } from "../src/index.js";
import { createApiClient, UnauthorizedError } from "../src/ui/auth.js";

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe("dashboard token auth", () => {
  it("authenticates against a token-protected server and clears rejected tokens", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-auth-"));
    initVault(dir, { locale: "en", initGit: false });
    const { server, url } = await startMonitorWebServer({
      port: 0,
      token: "secret",
      configOverrides: { vault: dir },
    });
    try {
      const store = memoryStore();
      const api = createApiClient(() => store, (p, init) => fetch(`${url}${p}`, init));
      const search = () =>
        api.apiFetch("/api/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: "x" }),
        });

      await expect(search()).rejects.toThrow(UnauthorizedError);

      api.setToken("wrong");
      await expect(search()).rejects.toThrow(UnauthorizedError);
      expect(store.map.size).toBe(0);

      api.setToken("secret");
      expect((await search()).status).toBe(200);

      api.clearToken();
      expect(store.map.size).toBe(0);
      await expect(search()).rejects.toThrow(UnauthorizedError);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to memory when storage is blocked", async () => {
    let sent: string | null = null;
    const api = createApiClient(
      () => {
        throw new Error("blocked");
      },
      async (_p, init) => {
        sent = new Headers(init?.headers).get("authorization");
        return new Response("{}");
      },
    );
    api.setToken("t");
    await api.apiFetch("/api/status");
    expect(sent).toBe("Bearer t");
  });
});
