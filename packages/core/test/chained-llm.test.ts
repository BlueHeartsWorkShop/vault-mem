import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatConfigYaml, loadConfig, redactConfigSecrets, resolveLlmEndpoints, VaultMemConfigSchema } from "../src/config.js";
import { createLlmProvider, type ChatMessage } from "../src/providers/index.js";

const nodeA = "http://node-a.local:11434";
const nodeB = "http://node-b.local:11434/v1";
const nodeC = "http://127.0.0.1:8010/v1";
const api = "https://api.example.com/v1";
const messages: ChatMessage[] = [{ role: "user", content: "hello" }];
const schema = { type: "object" };

function config(llm: Record<string, unknown> = {}) {
  return VaultMemConfigSchema.parse({
    llm: { url: nodeA, model: "model-a", fallbacks: [{ id: "node-2", url: nodeB, model: "model-b" }], ...llm },
  });
}

function models(...ids: string[]): Response {
  return Response.json({ data: ids.map((id) => ({ id })) });
}

function completion(content: string): Response {
  return Response.json({ choices: [{ message: { content } }] });
}

function mockFetch(respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => respond(String(input), init));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("chained LLM provider", () => {
  it("fails over in order after a probe failure and a chat HTTP 503", async () => {
    const fetch = mockFetch((url) => {
      if (url === `${nodeA}/models`) throw new Error("ECONNREFUSED");
      if (url === `${nodeB}/models`) return models("model-b");
      if (url === `${nodeB}/chat/completions`) return new Response("", { status: 503 });
      if (url === `${nodeC}/chat/completions`) return completion("node-3 response");
      throw new Error(`Unexpected URL ${url}`);
    });
    const provider = createLlmProvider(config({
      fallbacks: [
        { id: "node-2", url: nodeB, model: "model-b" },
        { id: "node-3", url: nodeC, model: "model-c" },
      ],
    }));

    await expect(provider.chat(messages)).resolves.toBe("node-3 response");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${nodeA}/models`,
      `${nodeB}/models`,
      `${nodeB}/chat/completions`,
      `${nodeC}/chat/completions`,
    ]);
  });

  it("skips a node over its input limit before making any network request to it", async () => {
    const fetch = mockFetch((url) => url.endsWith("/models") ? models("model-b") : completion("ok"));
    const provider = createLlmProvider(config({ maxInputChars: 4 }));

    await expect(provider.chat(messages)).resolves.toBe("ok");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${nodeB}/chat/completions`]);
  });

  it("rejects input exceeding every endpoint limit without fetching", async () => {
    const fetch = mockFetch(() => completion("unexpected"));
    const provider = createLlmProvider(config({
      maxInputChars: 4,
      fallbacks: [{ url: nodeB, maxInputChars: 3 }],
    }));
    await expect(provider.chat(messages)).rejects.toThrow("All LLM endpoints failed");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([0, 1_000])("caches a retryable failure for 60 seconds with a %i ms cooldown", async (cooldownMs) => {
    vi.useFakeTimers();
    let ready = false;
    const fetch = mockFetch((url) => {
      if (url === `${nodeA}/models`) return models("model-a");
      if (url === `${nodeB}/models`) return models("model-b");
      if (url === `${nodeA}/chat/completions`) {
        return ready ? completion("primary") : new Response("", { status: 503 });
      }
      return completion("fallback");
    });
    const provider = createLlmProvider(config({ cooldownMs }));

    await expect(provider.chat(messages)).resolves.toBe("fallback");
    expect((await provider.health()).chain?.[0]).toMatchObject({
      onCooldown: cooldownMs > 0, cooldownRemainingMs: cooldownMs || undefined,
    });

    ready = true;
    fetch.mockClear();
    await expect(provider.chat(messages)).resolves.toBe("fallback");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${nodeB}/chat/completions`]);

    await vi.advanceTimersByTimeAsync(1_000);
    await expect(provider.chat(messages)).resolves.toBe("fallback");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${nodeB}/chat/completions`, `${nodeB}/chat/completions`,
    ]);
    await vi.advanceTimersByTimeAsync(59_000);
    await expect(provider.chat(messages)).resolves.toBe("primary");
    expect((await provider.health()).chain?.[0]?.onCooldown).toBe(false);
    await expect(provider.chat(messages)).resolves.toBe("primary");
  });

  it("uses native Ollama requests before falling back to OpenAI-compatible requests", async () => {
    const fetch = mockFetch((url) => {
      if (url === `${nodeA}/api/tags`) return Response.json({ models: [{ name: "model-a:latest" }] });
      if (url === `${nodeA}/api/chat`) return new Response("", { status: 503 });
      return completion("mixed fallback");
    });
    const provider = createLlmProvider(config({
      provider: "ollama",
      fallbacks: [{ url: nodeB, provider: "openai-compatible", model: "model-b" }],
    }));

    await expect(provider.chat(messages)).resolves.toBe("mixed fallback");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${nodeA}/api/tags`, `${nodeA}/api/chat`, `${nodeB}/chat/completions`,
    ]);
  });

  it("calls each endpoint once when chatJson gets invalid JSON", async () => {
    const fetch = mockFetch((url) => {
      if (url.endsWith("/models")) return models("model-a", "model-b");
      return completion(url.startsWith(nodeA) ? "invalid JSON" : '{"ok":true}');
    });
    const provider = createLlmProvider(config());

    await expect(provider.chatJson(messages, schema)).resolves.toEqual({ ok: true });
    const chats = fetch.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(chats.map(([url]) => url)).toEqual([`${nodeA}/chat/completions`, `${nodeB}/chat/completions`]);
    expect(chats.map(([, init]) => JSON.parse(String(init?.body)).response_format.json_schema.schema)).toEqual([schema, schema]);
    const health = await provider.health();
    expect(health.chain?.map((node) => node.onCooldown)).toEqual([true, false]);
  });

  it("reports all JSON failures and clears an active cooldown after last-resort success", async () => {
    let fallback = " ";
    mockFetch((url) => {
      if (url.endsWith("/models")) return models("model-a", "model-b");
      return completion(url.startsWith(nodeA) ? "invalid JSON" : fallback);
    });
    const provider = createLlmProvider(config());

    await expect(provider.chatJson(messages, schema)).rejects.toThrow(
      "All LLM endpoints failed: primary (model-a): JSON parse error; node-2 (model-b): Empty response from model",
    );
    expect((await provider.health()).chain?.map((node) => node.onCooldown)).toEqual([true, true]);

    fallback = '{"ok":true}';
    await expect(provider.chatJson(messages, schema)).resolves.toEqual({ ok: true });
    expect((await provider.health()).chain?.map((node) => node.onCooldown)).toEqual([true, false]);
  });

  it("probes health in parallel with the configured timeout and reports the first online result", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    let finishPrimary!: (response: Response) => void;
    const pendingPrimary = new Promise<Response>((resolve) => { finishPrimary = resolve; });
    let fallbackOnline = true;
    const fetch = mockFetch((url) => {
      if (url === `${nodeA}/api/tags`) return pendingPrimary;
      return fallbackOnline ? models("model-b", "other-model") : new Response("", { status: 503 });
    });
    const provider = createLlmProvider(config({
      provider: "ollama",
      probeTimeoutMs: 250,
      fallbacks: [{ id: "node-2", provider: "openai-compatible", url: nodeB, model: "model-b" }],
    }));

    const health = provider.health();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${nodeA}/api/tags`, `${nodeB}/models`]);
    expect(timeout.mock.calls).toEqual([[250], [250]]);
    finishPrimary(new Response("", { status: 502 }));
    await expect(health).resolves.toMatchObject({
      online: true, provider: "openai-compatible", url: nodeB, models: ["model-b", "other-model"], modelReachable: true,
      chain: [
        { role: "primary", online: false, onCooldown: false, error: "HTTP 502" },
        { id: "node-2", role: "fallback", online: true, onCooldown: false },
      ],
    });
    fallbackOnline = false;
    await expect(provider.health()).resolves.toMatchObject({
      online: false, provider: "ollama", url: nodeA, models: [], modelReachable: false, error: "HTTP 502",
    });
  });

  it("isolates primary credentials by origin and honors explicit fallback environment keys", async () => {
    vi.stubEnv("VAULT_MEM_TEST_FALLBACK_KEY", "fallback-key");
    const fetch = mockFetch((url, init) => {
      if (url.endsWith("/models")) return models();
      const { model } = JSON.parse(String(init?.body));
      return model === "env-model" ? completion("ok") : new Response("", { status: 401 });
    });
    const provider = createLlmProvider(config({
      apiKey: "primary-key",
      fallbacks: [
        { url: nodeB, model: "isolated-model" },
        { model: "inherited-model" },
        { url: api, model: "env-model", apiKeyEnv: "VAULT_MEM_TEST_FALLBACK_KEY" },
      ],
    }));

    await expect(provider.chat(messages)).resolves.toBe("ok");
    const auth = fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization"));
    expect(auth).toEqual([
      "Bearer primary-key", "Bearer primary-key",
      null, null,
      "Bearer primary-key", "Bearer primary-key",
      "Bearer fallback-key",
    ]);
  });

  it("does not inherit a same-origin primary key when a fallback sets an empty key", async () => {
    const fetch = mockFetch((url) => url.endsWith("/models")
      ? new Response(null, { status: 503 }) : completion("fallback"));
    const provider = createLlmProvider(config({
      apiKey: "primary-key",
      fallbacks: [{ model: "model-b", apiKey: "" }],
    }));
    await expect(provider.chat(messages)).resolves.toBe("fallback");
    expect(fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization")))
      .toEqual(["Bearer primary-key", null]);
  });

  it("coalesces concurrent chats into one reachability probe per endpoint", async () => {
    let finishProbe!: (response: Response) => void;
    const pendingProbe = new Promise<Response>((resolve) => { finishProbe = resolve; });
    const fetch = mockFetch((url) => url.endsWith("/models") ? pendingProbe : completion("ok"));
    const provider = createLlmProvider(config());
    const chats = Promise.all([provider.chat(messages), provider.chat(messages)]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${nodeA}/models`]);
    finishProbe(models("model-a"));
    await expect(chats).resolves.toEqual(["ok", "ok"]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${nodeA}/models`, `${nodeA}/chat/completions`, `${nodeA}/chat/completions`,
    ]);
  });

  it("prefers an online node with the requested model for the health summary", async () => {
    mockFetch((url) => url.startsWith(nodeA) ? models("unrelated-model") : models("model-b"));
    const provider = createLlmProvider(config());
    await expect(provider.health()).resolves.toMatchObject({
      url: nodeB, online: true, modelReachable: true,
      chain: [{ online: true, modelReachable: false }, { online: true, modelReachable: true }],
    });
  });

  it("redacts credentials from health URLs, health errors, and failed chat attempts", async () => {
    const primary = "http://user:primary-secret@node-a.local:11434";
    const fallback = "http://username-secret@node-b.local:11434/v1";
    const error = `network error for ${primary} and ${fallback} with Bearer bearer-secret`;
    mockFetch(() => { throw new Error(error); });
    const provider = createLlmProvider(config({
      url: primary,
      fallbacks: [{ provider: "ollama", url: fallback, model: "model-b" }],
    }));
    const redactedError = "network error for http://***@node-a.local:11434 and http://***@node-b.local:11434/v1 with Bearer ***";
    await expect(provider.health()).resolves.toMatchObject({
      url: "http://user:***@node-a.local:11434/",
      error: redactedError,
      chain: [
        { url: "http://user:***@node-a.local:11434/", error: redactedError },
        { url: "http://***@node-b.local:11434/v1", error: redactedError },
      ],
    });
    await expect(provider.chat(messages)).rejects.toThrow(
      `All LLM endpoints failed: primary (model-a): unreachable, skipping; fallback-1 (model-b): ${redactedError}`,
    );
  });

  it("supports legacy fallbackUrl and fallbackModel with the provider factory", async () => {
    const fetch = mockFetch((url, init) => {
      if (url === `${nodeA}/models`) return new Response("", { status: 503 });
      if (url === `${nodeB}/models`) return models("legacy-model");
      const { model } = JSON.parse(String(init?.body));
      return completion(model);
    });
    const provider = createLlmProvider(config({ fallbacks: undefined, fallbackUrl: nodeB, fallbackModel: "legacy-model" }));

    await expect(provider.chat(messages)).resolves.toBe("legacy-model");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${nodeA}/models`, `${nodeB}/chat/completions`,
    ]);
    expect((await provider.health()).chain?.[1]?.id).toBe("legacy-fallback");
  });

  it("uses VAULT_MEM_LLM_FALLBACK_URL from loadConfig when the primary is down", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "vault-mem-chain-env-"));
    try {
      const configPath = path.join(vault, "config.yaml");
      fs.writeFileSync(configPath, `llm:\n  url: ${nodeA}\n  model: model-a\n`);
      vi.stubEnv("VAULT_MEM_LLM_URL", undefined);
      vi.stubEnv("VAULT_MEM_LLM_FALLBACK_URL", nodeB);
      const fetch = mockFetch((url) => url === `${nodeA}/models`
        ? new Response(null, { status: 503 }) : completion("env fallback"));
      const provider = createLlmProvider(loadConfig({ vault, configPath }));
      await expect(provider.chat(messages)).resolves.toBe("env fallback");
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        `${nodeA}/models`, `${nodeB}/chat/completions`,
      ]);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });
});

describe("LLM fallback configuration", () => {
  it("redacts keys and URL passwords while preserving optional URLs and other entry fields", () => {
    const withPassword = (base: string) => {
      const url = new URL(base);
      url.username = "user";
      url.password = "test-password";
      return url.href;
    };
    const cfg = config({
      url: withPassword(nodeA),
      fallbackUrl: withPassword(nodeB),
      fallbacks: [
        { id: "with-url", url: withPassword(api), apiKey: "test-key", timeoutMs: 500 },
        { id: "same-origin", model: "alternate", apiKey: "other-key" },
      ],
    });

    const redacted = redactConfigSecrets(cfg);
    expect(redacted.llm.fallbacks).toEqual([
      { ...cfg.llm.fallbacks?.[0], url: "https://user:***@api.example.com/v1", apiKey: "***" },
      { ...cfg.llm.fallbacks?.[1], apiKey: "***" },
    ]);
    expect(new URL(redacted.llm.url).password).toBe("***");
    expect(new URL(redacted.llm.fallbackUrl!).password).toBe("***");
    expect(cfg.llm.fallbacks?.[0]?.apiKey).toBe("test-key");
    expect(Object.hasOwn(redactConfigSecrets(VaultMemConfigSchema.parse({})).llm, "fallbacks")).toBe(false);
    expect(Object.hasOwn(redactConfigSecrets(config({ fallbacks: undefined })).llm, "fallbacks")).toBe(false);
    expect(redactConfigSecrets(config({ fallbacks: [] })).llm.fallbacks).toEqual([]);
    const yaml = formatConfigYaml(cfg, { redactApiKeys: true });
    expect(yaml).toContain("https://user:***@api.example.com/v1");
    expect(yaml).toContain('apiKey: "***"');
    expect(yaml).not.toMatch(/test-password|test-key|other-key/);
  });

  it("excludes disabled fallbacks and assigns unique IDs around explicit IDs", () => {
    const endpoints = resolveLlmEndpoints(config({
      fallbackUrl: nodeC,
      fallbacks: [
        { model: "disabled", enabled: false },
        { model: "auto" },
        { id: "fallback-1", model: "explicit" },
        { id: "legacy-fallback", model: "other" },
        { id: "primary", model: "duplicate" },
      ],
    }));
    expect(endpoints.map(({ id, model }) => [id, model])).toEqual([
      ["primary", "model-a"], ["fallback-2", "auto"], ["fallback-1", "explicit"],
      ["legacy-fallback", "other"], ["fallback-3", "duplicate"], ["fallback-4", "model-a"],
    ]);
  });

  it.each(["ftp://example.com", "http://["])("rejects an invalid fallback URL %s", (url) => {
    expect(() => config({ fallbacks: [{ url }] })).toThrow("Expected an HTTP or HTTPS URL");
  });

  it("rejects endpoint and credential overrides in vault-mem.yaml", () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "vault-mem-chain-"));
    try {
      const configPath = path.join(vault, "config.yaml");
      for (const [field, value] of [
        ["fallbacks", `[{url: "${nodeB}"}]`],
        ["url", nodeA],
        ["fallbackUrl", nodeB],
        ["apiKey", "test-key"],
        ["apiKeyEnv", "VAULT_MEM_TEST_FALLBACK_KEY"],
      ]) {
        fs.writeFileSync(path.join(vault, "vault-mem.yaml"), `llm:\n  ${field}: ${value}\n`);
        expect(() => loadConfig({ vault, configPath })).toThrow(field);
      }
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("normalizes trailing slashes and treats /v1 as part of an OpenAI-compatible endpoint", () => {
    const fallbacks = [{ url: "http://NODE-A.local:11434///" }, { url: `${nodeA}/v1///` }];
    expect(resolveLlmEndpoints(config({ fallbacks })).map((node) => node.url)).toEqual([nodeA, `${nodeA}/v1///`]);
    expect(resolveLlmEndpoints(config({ provider: "ollama", fallbacks })).map((node) => node.url)).toEqual([nodeA]);
  });

  it("inherits cfg.llm.timeoutMs (120000 default and custom e.g. 45000) when a fallback entry omits timeoutMs", () => {
    const defaultCfg = config({ fallbacks: [{ model: "b" }] });
    expect(resolveLlmEndpoints(defaultCfg).map((node) => node.timeoutMs)).toEqual([120000, 120000]);

    const customCfg = config({ timeoutMs: 45000, fallbacks: [{ model: "b" }, { model: "c", timeoutMs: 10000 }] });
    expect(resolveLlmEndpoints(customCfg).map((node) => node.timeoutMs)).toEqual([45000, 45000, 10000]);
  });

  it("retries a fallback endpoint up to 3 total attempts with maxRetries: 2, succeeding on 3rd or failing over", async () => {
    let fallbackAttempts = 0;
    mockFetch((url) => {
      if (url === `${nodeA}/models`) throw new Error("ECONNREFUSED");
      if (url === `${nodeB}/models`) return models("model-b");
      if (url === `${nodeB}/chat/completions`) {
        fallbackAttempts++;
        if (fallbackAttempts < 3) return new Response("", { status: 503 });
        return completion("success on 3rd");
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const providerSucceeds = createLlmProvider(config({
      fallbacks: [
        { id: "node-2", url: nodeB, model: "model-b", maxRetries: 2 },
        { id: "node-3", url: nodeC, model: "model-c" },
      ],
    }));
    await expect(providerSucceeds.chat(messages)).resolves.toBe("success on 3rd");
    expect(fallbackAttempts).toBe(3);

    let failAttempts = 0;
    mockFetch((url) => {
      if (url === `${nodeA}/models`) throw new Error("ECONNREFUSED");
      if (url === `${nodeB}/models`) return models("model-b");
      if (url === `${nodeB}/chat/completions`) {
        failAttempts++;
        return new Response("", { status: 503 });
      }
      if (url === `${nodeC}/chat/completions`) return completion("node-3 failover");
      throw new Error(`Unexpected URL ${url}`);
    });
    const providerFailover = createLlmProvider(config({
      fallbacks: [
        { id: "node-2", url: nodeB, model: "model-b", maxRetries: 2 },
        { id: "node-3", url: nodeC, model: "model-c" },
      ],
    }));
    await expect(providerFailover.chat(messages)).resolves.toBe("node-3 failover");
    expect(failAttempts).toBe(3);
  });

  it("omits or sets fetch init.signal based on enableTimeout for openai-compatible and ollama fallbacks", async () => {
    const signals: Record<string, AbortSignal | null | undefined> = {};
    mockFetch((url, init) => {
      if (url === `${nodeA}/models`) throw new Error("ECONNREFUSED");
      if (url === `${nodeB}/models`) return models("model-b");
      if (url === `${nodeB}/chat/completions`) {
        signals.openai = init?.signal;
        return completion("ok-openai");
      }
      if (url === "http://node-b.local:11434/api/chat") {
        signals.ollama = init?.signal;
        return Response.json({ message: { content: "ok-ollama" } });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const openaiDisabled = createLlmProvider(config({
      fallbacks: [{ provider: "openai-compatible", url: nodeB, model: "model-b", enableTimeout: false }],
    }));
    await expect(openaiDisabled.chat(messages)).resolves.toBe("ok-openai");
    expect(signals.openai).toBeUndefined();

    const ollamaDisabled = createLlmProvider(config({
      fallbacks: [{ provider: "ollama", url: nodeB, model: "model-b", enableTimeout: false }],
    }));
    await expect(ollamaDisabled.chat(messages)).resolves.toBe("ok-ollama");
    expect(signals.ollama).toBeUndefined();

    const openaiEnabled = createLlmProvider(config({
      fallbacks: [{ provider: "openai-compatible", url: nodeB, model: "model-b", enableTimeout: true }],
    }));
    await expect(openaiEnabled.chat(messages)).resolves.toBe("ok-openai");
    expect(signals.openai).toBeInstanceOf(AbortSignal);
  });
});
