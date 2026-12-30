import { App, applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import type { VaultMonitorStatus } from "../status.js";
import { createApiClient, UnauthorizedError } from "./auth.js";

export type HostContextState = {
  theme?: "light" | "dark";
  locale?: string;
};

export type TransportCallbacks = {
  onHostContext: (ctx: HostContextState) => void;
  onStatusPush: (status: VaultMonitorStatus) => void;
  onUnauthorized: () => void;
};

export class SessionChangedError extends Error {}

export interface ConsoleTransport {
  connect(): Promise<boolean>;
  hasToken(): boolean;
  setToken(token: string): void;
  clearToken(): void;
  getAuthVersion(): number;
  bumpAuthVersion(): void;
  request<T>(
    tool: string,
    path: string,
    args?: Record<string, unknown>,
    post?: boolean,
    allowFailure?: boolean,
  ): Promise<T>;
}

export function createConsoleTransport(callbacks: TransportCallbacks): ConsoleTransport {
  const api = createApiClient(() => window.sessionStorage, (input, init) => fetch(input, init));
  let appPromise: Promise<App | undefined> | undefined;
  let authVersion = 0;

  function applyContext(ctx?: ReturnType<App["getHostContext"]>): void {
    if (ctx?.theme) {
      applyDocumentTheme(ctx.theme);
      document.documentElement.style.colorScheme = ctx.theme;
    }
    if (ctx?.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
    callbacks.onHostContext({
      theme: ctx?.theme === "dark" || ctx?.theme === "light" ? ctx.theme : undefined,
      locale: ctx?.locale,
    });
  }

  async function connectApp(): Promise<App | undefined> {
    if (window.parent === window) return undefined;
    const app = new App({ name: "Vault Mem Console", version: "0.9.1" }, {});
    let active = true;
    app.onhostcontextchanged = () => {
      if (active) applyContext(app.getHostContext());
    };
    app.ontoolresult = (result) => {
      const status = result.structuredContent as unknown as VaultMonitorStatus | undefined;
      if (active && status?.vault) callbacks.onStatusPush(status);
    };
    let timer: number | undefined;
    try {
      await Promise.race([
        app.connect(),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error("MCP App timeout")), 1500);
        }),
      ]);
      applyContext(app.getHostContext());
      return app;
    } catch {
      active = false;
      return undefined;
    } finally {
      window.clearTimeout(timer);
    }
  }

  function ensureConnected(): Promise<App | undefined> {
    if (!appPromise) appPromise = connectApp();
    return appPromise;
  }

  return {
    async connect(): Promise<boolean> {
      const app = await ensureConnected();
      return Boolean(app);
    },
    hasToken(): boolean {
      return Boolean(api.getToken());
    },
    setToken(token: string): void {
      api.setToken(token);
    },
    clearToken(): void {
      api.clearToken();
    },
    getAuthVersion(): number {
      return authVersion;
    },
    bumpAuthVersion(): void {
      authVersion += 1;
    },
    async request<T>(
      tool: string,
      path: string,
      args: Record<string, unknown> = {},
      post = false,
      allowFailure = false,
    ): Promise<T> {
      const version = authVersion;
      const app = await ensureConnected();
      let data: unknown;
      let failure: string | undefined;
      if (app) {
        const result = await app.callServerTool({ name: tool, arguments: args });
        data = result.structuredContent;
        if (result.isError) {
          failure = result.content.find((item) => item.type === "text")?.text ?? "Operation failed";
        }
      } else {
        try {
          const response = await api.apiFetch(
            path,
            post
              ? {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(args),
                }
              : undefined,
          );
          data = await response.json();
          if (!response.ok) failure = response.statusText || "Operation failed";
        } catch (err) {
          if (version !== authVersion) throw new SessionChangedError();
          if (err instanceof UnauthorizedError) callbacks.onUnauthorized();
          throw err;
        }
      }
      if (version !== authVersion) throw new SessionChangedError();
      if (failure && (!allowFailure || !data)) {
        throw new Error((data as { error?: string } | undefined)?.error ?? failure);
      }
      return data as T;
    },
  };
}

export function canReportError(err: unknown): boolean {
  return !(err instanceof UnauthorizedError || err instanceof SessionChangedError);
}

export { UnauthorizedError };
