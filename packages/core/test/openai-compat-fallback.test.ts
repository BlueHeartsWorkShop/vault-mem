import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAiCompatLlmProvider } from "../src/providers/openai-compat.js";
import type { ChatMessage } from "../src/providers/types.js";

describe("OpenAiCompatLlmProvider fallback URL", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const primaryUrl = "http://primary:11434/v1";
  const fallbackUrl = "http://fallback:11434/v1";

  const makeProvider = (
    overrides: Partial<{
      url: string;
      model: string;
      fallbackUrl: string | undefined;
      fallbackModel: string;
      apiKey: string;
    }> = {},
  ) =>
    new OpenAiCompatLlmProvider({
      url: overrides.url ?? primaryUrl,
      model: overrides.model ?? "primary-model",
      fallbackUrl: "fallbackUrl" in overrides ? overrides.fallbackUrl : fallbackUrl,
      fallbackModel: overrides.fallbackModel ?? "fallback-model",
      apiKey: overrides.apiKey ?? "test-key",
    });

  it("a) falls back immediately to fallbackUrl + fallbackModel when primary /models probe fails", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${url.hostname}${url.pathname}`);
      if (url.hostname === "primary" && url.pathname === "/v1/models") {
        throw new Error("ECONNREFUSED");
      }
      if (url.hostname === "fallback" && url.pathname === "/v1/chat/completions") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
        return new Response(
          JSON.stringify({ choices: [{ message: { content: `ok:${body.model}` } }] }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    });

    const provider = makeProvider();
    const messages: ChatMessage[] = [{ role: "user", content: "hello" }];
    const result = await provider.chat(messages);
    expect(result).toBe("ok:fallback-model");
    expect(calls).toEqual(["primary/v1/models", "fallback/v1/chat/completions"]);
  });

  it("b) falls back to fallbackUrl + fallbackModel when primary /chat/completions returns 503", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${url.hostname}${url.pathname}`);
      if (url.hostname === "primary" && url.pathname === "/v1/models") {
        return new Response(JSON.stringify({ data: [{ id: "primary-model" }] }), { status: 200 });
      }
      if (url.hostname === "primary" && url.pathname === "/v1/chat/completions") {
        return new Response("Service Unavailable", { status: 503 });
      }
      if (url.hostname === "fallback" && url.pathname === "/v1/chat/completions") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
        return new Response(
          JSON.stringify({ choices: [{ message: { content: `fb:${body.model}` } }] }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    });

    const provider = makeProvider();
    const messages: ChatMessage[] = [{ role: "user", content: "hello" }];
    const result = await provider.chat(messages);
    expect(result).toBe("fb:fallback-model");
    expect(calls).toEqual([
      "primary/v1/models",
      "primary/v1/chat/completions",
      "fallback/v1/chat/completions",
    ]);
  });

  it("c) returns online fallback health when primary health() fails", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.hostname === "primary") {
        throw new Error("ECONNREFUSED");
      }
      if (url.hostname === "fallback" && url.pathname === "/v1/models") {
        return new Response(JSON.stringify({ data: [{ id: "fallback-model" }] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const provider = makeProvider();
    const health = await provider.health();
    expect(health.online).toBe(true);
    expect(health.url).toBe(fallbackUrl);
    expect(health.models).toEqual(["fallback-model"]);
    expect(health.modelReachable).toBe(true);
  });
});
