import { normalizeUrl, redactSensitiveText, redactUrlPassword, type ResolvedLlmEndpoint } from "../config.js";
import { parseJsonResponse } from "./types.js";
import type { ChainNodeHealth, ChatMessage, ChatOptions, LlmProvider, ProviderHealth } from "./types.js";

export interface ChainedLlmEndpointConfig extends Pick<ResolvedLlmEndpoint, "id" | "role" | "provider" | "url" | "model"> {
  client: LlmProvider;
  maxInputChars?: number;
  maxRetries?: number;
}

function endpointKey(ep: ChainedLlmEndpointConfig): string {
  return JSON.stringify([ep.id, ep.provider, normalizeUrl(ep.url, ep.provider), ep.model]);
}

export interface ChainedLlmProviderOptions {
  endpoints: ChainedLlmEndpointConfig[];
  probeTimeoutMs?: number;
  cooldownMs?: number;
  reachabilityOkTtlMs?: number;
  reachabilityFailTtlMs?: number;
}

export class ChainedLlmProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;
  readonly url: string;
  private readonly endpoints: ChainedLlmEndpointConfig[];
  private readonly probeTimeoutMs: number;
  private readonly cooldownMs: number;
  private readonly reachabilityOkTtlMs: number;
  private readonly reachabilityFailTtlMs: number;
  private readonly reachabilityCache = new Map<string, { until: number; ok: boolean }>();
  private readonly inFlightProbes = new Map<string, Promise<boolean>>();
  private readonly cooldownMap = new Map<string, number>();

  constructor(options: ChainedLlmProviderOptions) {
    if (!options.endpoints?.length) {
      throw new Error("ChainedLlmProvider requires at least one endpoint");
    }
    this.endpoints = options.endpoints;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 2_000;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.reachabilityOkTtlMs = options.reachabilityOkTtlMs ?? 15_000;
    this.reachabilityFailTtlMs = options.reachabilityFailTtlMs ?? 60_000;

    this.name = this.endpoints[0].client.name;
    this.model = this.endpoints[0].model;
    this.url = this.endpoints[0].url;
  }

  private setReachability(key: string, ok: boolean): void {
    const ttl = ok ? this.reachabilityOkTtlMs : this.reachabilityFailTtlMs;
    this.reachabilityCache.set(key, { until: Date.now() + ttl, ok });
  }

  private async probe(ep: ChainedLlmEndpointConfig, probeTimeoutMs = this.probeTimeoutMs): Promise<ProviderHealth> {
    try {
      return await ep.client.health(probeTimeoutMs);
    } catch (err) {
      return {
        online: false,
        provider: ep.provider,
        url: redactUrlPassword(ep.url),
        models: [],
        modelReachable: false,
        error: redactSensitiveText(err instanceof Error ? err.message : String(err)),
      };
    }
  }

  private async checkReachability(ep: ChainedLlmEndpointConfig): Promise<boolean> {
    const key = endpointKey(ep);
    const cached = this.reachabilityCache.get(key);
    if (cached && cached.until > Date.now()) return cached.ok;

    const pending = this.inFlightProbes.get(key);
    if (pending) return pending;

    const probe = this.probe(ep).then((health) => {
      const ok = health.online && health.modelReachable;
      this.setReachability(key, ok);
      return ok;
    }).finally(() => this.inFlightProbes.delete(key));
    this.inFlightProbes.set(key, probe);
    return probe;
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    return this.runChat(messages, options, (raw) => raw);
  }

  async chatJson<T = unknown>(
    messages: ChatMessage[],
    schema: Record<string, unknown>,
    options: Omit<ChatOptions, "jsonSchema"> = {},
  ): Promise<T> {
    return this.runChat(messages, { ...options, jsonSchema: schema }, (raw) => {
      try {
        return parseJsonResponse<T>(raw);
      } catch {
        throw new Error("JSON parse error");
      }
    });
  }

  private async runChat<T>(
    messages: ChatMessage[],
    options: ChatOptions,
    decode: (raw: string) => T,
  ): Promise<T> {
    const inputChars = messages.reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
    const maxInputChars = this.endpoints.map((ep) => ep.maxInputChars ?? 0);
    const lastEligible = maxInputChars.map((limit) => limit <= 0 || inputChars <= limit).lastIndexOf(true);
    const attempts: string[] = [];

    for (const [i, ep] of this.endpoints.entries()) {
      const label = redactSensitiveText(`${ep.id} (${ep.model})`);
      const limit = maxInputChars[i];
      if (limit > 0 && inputChars > limit) {
        attempts.push(`${label}: input chars ${inputChars} exceeds max ${limit}`);
        continue;
      }

      const key = endpointKey(ep);
      const hasLaterCandidate = i < lastEligible;
      // Keep the last eligible endpoint available as a last resort.
      if (hasLaterCandidate && (this.cooldownMap.get(key) ?? 0) > Date.now()) {
        attempts.push(`${label}: on cooldown, skipping`);
        continue;
      }
      if (hasLaterCandidate && !(await this.checkReachability(ep))) {
        attempts.push(`${label}: unreachable, skipping`);
        continue;
      }

      const maxAttempts = 1 + Math.max(0, ep.maxRetries ?? 0);
      for (let attempt = 0; attempt < maxAttempts; ++attempt) {
        try {
          const raw = await ep.client.chat(messages, options);
          if (typeof raw !== "string" || raw.trim() === "") throw new Error("Empty response from model");
          const result = decode(raw);
          this.cooldownMap.delete(key);
          this.setReachability(key, true);
          return result;
        } catch (err) {
          if (attempt < maxAttempts - 1) continue;
          const message = err instanceof Error ? err.message : String(err);
          this.cooldownMap.set(key, Date.now() + this.cooldownMs);
          if (/HTTP (?:429|5\d\d)\b|memory|timeout|abort|fetch failed|econnrefused|ehostunreach|enetunreach|etimedout|network|socket/i.test(message)) {
            this.setReachability(key, false);
          }
          attempts.push(`${label}: ${redactSensitiveText(message).slice(0, 120)}`);
        }
      }
    }

    throw new Error("All LLM endpoints failed: " + attempts.join("; "));
  }

  async health(probeTimeoutMs = this.probeTimeoutMs): Promise<ProviderHealth> {
    const results = await Promise.all(this.endpoints.map((ep) => this.probe(ep, probeTimeoutMs)));
    const now = Date.now();
    const chain: ChainNodeHealth[] = this.endpoints.map((ep, index) => {
      const health = results[index];
      const remaining = Math.max(0, (this.cooldownMap.get(endpointKey(ep)) ?? now) - now);
      return {
        id: ep.id,
        role: ep.role,
        provider: ep.provider,
        url: redactUrlPassword(ep.url),
        model: ep.model,
        online: health.online,
        modelReachable: health.modelReachable,
        onCooldown: remaining > 0,
        cooldownRemainingMs: remaining || undefined,
        error: health.error === undefined ? undefined : redactSensitiveText(health.error),
      };
    });

    const preferred = chain.find((node) => node.online && node.modelReachable && !node.onCooldown)
      ?? chain.find((node) => node.online && node.modelReachable)
      ?? chain.find((node) => node.online)
      ?? chain.find((node) => node.role === "primary")
      ?? chain[0];
    const summary = results[chain.indexOf(preferred)];
    return {
      ...summary,
      url: redactUrlPassword(summary.url),
      error: summary.error === undefined ? undefined : redactSensitiveText(summary.error),
      chain,
    };
  }
}
