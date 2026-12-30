import { redactSensitiveText, redactUrlPassword, sameOrigin } from "../config.js";
import {
  parseJsonResponse,
  stripCodeFence,
  type ChatMessage,
  type ChatOptions,
  type EmbedProvider,
  type LlmProvider,
  type ProviderHealth,
} from "./types.js";

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function buildHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

export class OpenAiCompatLlmProvider implements LlmProvider {
  readonly name = "openai-compatible";
  readonly url: string;
  readonly model: string;
  private readonly fallbackModel?: string;
  private readonly fallbackUrl?: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly probeTimeoutMs: number;
  private readonly enableTimeout: boolean;
  private primaryReachableCache?: { at: number; ok: boolean };

  constructor(options: {
    url: string;
    model: string;
    fallbackModel?: string;
    fallbackUrl?: string;
    apiKey?: string;
    timeoutMs?: number;
    probeTimeoutMs?: number;
    enableTimeout?: boolean;
  }) {
    this.url = normalizeBaseUrl(options.url);
    this.model = options.model;
    this.fallbackModel = options.fallbackModel;
    this.fallbackUrl = options.fallbackUrl
      ? normalizeBaseUrl(options.fallbackUrl)
      : undefined;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 2_000;
    this.enableTimeout = options.enableTimeout ?? true;
  }

  private async requestChat(
    model: string,
    messages: ChatMessage[],
    options: ChatOptions,
    baseUrl: string = this.url,
  ): Promise<string> {
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 4096,
    };
    if (options.jsonSchema) {
      body.response_format = {
        type: "json_schema",
        json_schema: { name: "output", schema: options.jsonSchema },
      };
    }
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(sameOrigin(baseUrl, this.url) ? this.apiKey : undefined),
      body: JSON.stringify(body),
      signal: this.enableTimeout ? AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${redactSensitiveText(text).slice(0, 240)}`);
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return payload.choices?.[0]?.message?.content ?? "";
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const { text } = await this.chatWithFallback(messages, options);
    return options.jsonSchema ? text : stripCodeFence(text);
  }

  private get hasFallback(): boolean {
    return Boolean(
      (this.fallbackUrl && this.fallbackUrl !== this.url) ||
        (this.fallbackModel && this.fallbackModel !== this.model),
    );
  }

  private requestFallback(messages: ChatMessage[], options: ChatOptions): Promise<string> {
    return this.requestChat(this.fallbackModel ?? this.model, messages, options, this.fallbackUrl ?? this.url);
  }

  private async chatWithFallback(
    messages: ChatMessage[],
    options: ChatOptions,
  ): Promise<{ text: string; usedFallback: boolean }> {
    if (await this.isPrimaryReachable()) {
      try {
        const text = await this.requestChat(this.model, messages, options);
        if (!this.hasFallback || text.trim() !== "") return { text, usedFallback: false };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const retryable = /HTTP (?:429|500|502|503|504|507)\b|memory|timeout|abort|fetch failed|econnrefused|ehostunreach|enetunreach|etimedout|network|socket/i.test(msg);
        if (!retryable || !this.hasFallback) throw err;
        if (this.fallbackUrl && this.fallbackUrl !== this.url) {
          this.primaryReachableCache = { at: Date.now(), ok: false };
        }
      }
    }
    return { text: await this.requestFallback(messages, options), usedFallback: true };
  }

  async chatJson<T = unknown>(
    messages: ChatMessage[],
    schema: Record<string, unknown>,
    options: Omit<ChatOptions, "jsonSchema"> = {},
  ): Promise<T> {
    const jsonOptions = { ...options, jsonSchema: schema };
    const { text, usedFallback } = await this.chatWithFallback(messages, jsonOptions);
    try {
      return parseJsonResponse<T>(text);
    } catch (err) {
      if (usedFallback || !this.hasFallback) throw err;
      return parseJsonResponse<T>(await this.requestFallback(messages, jsonOptions));
    }
  }

  private async checkHealth(baseUrl: string, model: string, probeTimeoutMs: number): Promise<ProviderHealth> {
    const url = redactUrlPassword(baseUrl);
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: buildHeaders(sameOrigin(baseUrl, this.url) ? this.apiKey : undefined),
        signal: AbortSignal.timeout(probeTimeoutMs),
      });
      if (!res.ok) {
        return {
          online: false,
          provider: this.name,
          url,
          models: [],
          modelReachable: false,
          error: `HTTP ${res.status}`,
        };
      }
      const payload = (await res.json()) as {
        data?: Array<{ id?: string }>;
      };
      const models = (payload.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id));
      return {
        online: true,
        provider: this.name,
        url,
        models,
        modelReachable: models.length === 0 || models.includes(model),
      };
    } catch (err) {
      return {
        online: false,
        provider: this.name,
        url,
        models: [],
        modelReachable: false,
        error: redactSensitiveText(err instanceof Error ? err.message : String(err)),
      };
    }
  }

  private async isPrimaryReachable(): Promise<boolean> {
    if (!this.fallbackUrl || this.fallbackUrl === this.url) {
      return true;
    }
    const now = Date.now();
    if (this.primaryReachableCache) {
      const cache = this.primaryReachableCache;
      if (cache.ok && now - cache.at < 15_000) {
        return true;
      }
      if (!cache.ok && now - cache.at < 60_000) {
        return false;
      }
    }
    try {
      const res = await fetch(`${this.url}/models`, {
        headers: buildHeaders(this.apiKey),
        signal: AbortSignal.timeout(this.probeTimeoutMs),
      });
      const ok = res.ok;
      this.primaryReachableCache = { at: now, ok };
      return ok;
    } catch {
      this.primaryReachableCache = { at: now, ok: false };
      return false;
    }
  }

  async health(probeTimeoutMs = this.probeTimeoutMs): Promise<ProviderHealth> {
    const primary = await this.checkHealth(this.url, this.model, probeTimeoutMs);
    if (primary.online) {
      return primary;
    }
    if (this.fallbackUrl && this.fallbackUrl !== this.url) {
      const fb = await this.checkHealth(this.fallbackUrl, this.fallbackModel ?? this.model, probeTimeoutMs);
      if (fb.online) {
        return fb;
      }
    }
    return primary;
  }
}

export class OpenAiCompatEmbedProvider implements EmbedProvider {
  readonly name = "openai-compatible";
  readonly url: string;
  readonly model: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;

  constructor(options: {
    url: string;
    model: string;
    apiKey?: string;
    timeoutMs?: number;
  }) {
    this.url = normalizeBaseUrl(options.url);
    this.model = options.model;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private async requestEmbed(inputs: string[]): Promise<number[][]> {
    const res = await fetch(`${this.url}/embeddings`, {
      method: "POST",
      headers: buildHeaders(this.apiKey),
      body: JSON.stringify({ model: this.model, input: inputs }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`embed HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    const payload = (await res.json()) as {
      data?: Array<{ index?: number; embedding: number[] }>;
    };
    const rows = [...(payload.data ?? [])].sort(
      (a, b) => (a.index ?? 0) - (b.index ?? 0),
    );
    return rows.map((row) => row.embedding);
  }

  async embed(inputs: string[]): Promise<number[][]> {
    if (inputs.length === 0) return [];
    try {
      return await this.requestEmbed(inputs);
    } catch {
      return await this.requestEmbed(inputs);
    }
  }

  async health(): Promise<ProviderHealth> {
    const url = redactUrlPassword(this.url);
    try {
      const res = await fetch(`${this.url}/models`, {
        headers: buildHeaders(this.apiKey),
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) {
        return {
          online: false,
          provider: this.name,
          url,
          models: [],
          modelReachable: false,
          error: `HTTP ${res.status}`,
        };
      }
      const payload = (await res.json()) as {
        data?: Array<{ id?: string }>;
      };
      const models = (payload.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id));
      return {
        online: true,
        provider: this.name,
        url,
        models,
        modelReachable: models.length === 0 || models.includes(this.model),
      };
    } catch (err) {
      return {
        online: false,
        provider: this.name,
        url,
        models: [],
        modelReachable: false,
        error: redactSensitiveText(err instanceof Error ? err.message : String(err)),
      };
    }
  }
}
