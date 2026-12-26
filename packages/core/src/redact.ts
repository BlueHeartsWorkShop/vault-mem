import fs from "node:fs";
import path from "node:path";
import { expandTilde } from "./config.js";

export interface RedactOptions {
  pii?: boolean;
  redactPii?: boolean;
}

const REDACTED = "[REDACTED]";

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globToRegexSource(pattern: string): string {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

export function redact(
  input: string,
  options: boolean | RedactOptions = false,
): string {
  const pii =
    typeof options === "boolean"
      ? options
      : Boolean(options?.pii ?? options?.redactPii ?? false);

  let out = input;

  // PEM private key blocks (multiline, must run before other token rules).
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    REDACTED,
  );

  // Authorization: Bearer <token>
  out = out.replace(
    /(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
    `$1${REDACTED}`,
  );

  // URL basic auth: scheme://user:pass@host
  out = out.replace(
    /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g,
    `$1${REDACTED}@`,
  );

  // JWT
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    REDACTED,
  );

  // OpenAI / Anthropic / generic sk- keys
  out = out.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, REDACTED);

  // GitHub tokens
  out = out.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}\b/g, REDACTED);
  out = out.replace(/\bgithub_pat_[A-Za-z0-9_]{10,}\b/g, REDACTED);

  // AWS access keys
  out = out.replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED);

  // Google API keys
  out = out.replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, REDACTED);

  // Slack tokens
  out = out.replace(/\bxox[baprs]-[0-9A-Za-z-]+/g, REDACTED);

  if (pii) {
    // Email addresses
    out = out.replace(
      /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      REDACTED,
    );

    // Korean phone numbers
    out = out.replace(
      /(?<!\d)0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g,
      REDACTED,
    );

    // US / international style phone numbers
    out = out.replace(
      /(?<!\d)(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}(?!\d)/g,
      REDACTED,
    );
    out = out.replace(
      /(?<!\d)\+\d{1,3}[-.\s]?(?:\(?\d{2,4}\)?[-.\s]?){2,4}\d{3,4}(?!\d)/g,
      REDACTED,
    );
  }

  return out;
}

export function loadIgnorePatterns(vault: string): string[] {
  const file = path.join(expandTilde(vault), ".vaultmemignore");
  try {
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, "utf8");
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
  } catch {
    return [];
  }
}

export function isIgnored(relPath: string, patterns: string[]): boolean {
  const rel = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!rel) return false;

  for (const rawPattern of patterns) {
    const trimmed = rawPattern.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("!")) continue;

    const dirOnly = trimmed.endsWith("/");
    let pattern = trimmed.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!pattern) continue;

    const anchored = pattern.startsWith("/") || pattern.includes("/");
    pattern = pattern.replace(/^\/+/, "");
    const body = globToRegexSource(pattern);

    if (dirOnly) {
      const rx = anchored
        ? new RegExp(`^${body}(?:/|$)`)
        : new RegExp(`(?:^|/)${body}(?:/|$)`);
      if (rx.test(rel)) return true;
      continue;
    }

    if (anchored) {
      if (new RegExp(`^${body}$`).test(rel)) return true;
      // Also match if the pattern names a directory with ignored children.
      if (new RegExp(`^${body}/`).test(rel)) return true;
    } else {
      if (new RegExp(`(?:^|/)${body}$`).test(rel)) return true;
      if (new RegExp(`(?:^|/)${body}/`).test(rel)) return true;
    }
  }

  return false;
}
