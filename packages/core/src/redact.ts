import fs from "node:fs";
import path from "node:path";
import { expandTilde } from "./config.js";

export interface RedactOptions {
  pii?: boolean;
  redactPii?: boolean;
}

const REDACTED = "[REDACTED]";

// Match the glob from right to left without regex backtracking.
function matchesGlob(rel: string, pattern: string, anchored: boolean): boolean {
  let next = new Uint8Array(rel.length + 1);
  let current = new Uint8Array(rel.length + 1);
  for (let i = 0; i <= rel.length; i++) {
    next[i] = Number(i === rel.length || rel[i] === "/");
  }

  const tokens = pattern.match(/\*\*\/|\*\*|[\s\S]/g) ?? [];
  for (const token of tokens.reverse()) {
    let slashMatched = false;
    for (let i = rel.length; i >= 0; i--) {
      const ch = rel[i];
      if (token === "**/") {
        if (ch === "/" && next[i + 1]) slashMatched = true;
        current[i] = Number(next[i] || slashMatched);
      } else if (token === "**" || token === "*") {
        current[i] = next[i] || (ch && (token === "**" || ch !== "/") ? current[i + 1] : 0);
      } else {
        current[i] = ch && (token === "?" ? ch !== "/" : token === ch) ? next[i + 1] : 0;
      }
    }
    [next, current] = [current, next];
  }

  if (next[0]) return true;
  if (anchored) return false;
  for (let i = 1; i < rel.length; i++) {
    if (rel[i - 1] === "/" && next[i]) return true;
  }
  return false;
}

function redactPem(input: string): string {
  const markers = input.matchAll(/-----(BEGIN|END) [A-Z0-9 ]{0,64}PRIVATE KEY-----/g);
  let out = "";
  let cursor = 0;
  let bodyStart = 0;
  for (const marker of markers) {
    if (bodyStart) {
      cursor = marker[1] === "END"
        ? marker.index + marker[0].length
        : Math.min(bodyStart + 4096, marker.index);
      bodyStart = 0;
    }
    if (marker[1] === "BEGIN") {
      out += input.slice(cursor, marker.index) + REDACTED;
      bodyStart = marker.index + marker[0].length;
    }
  }
  return out + input.slice(bodyStart ? bodyStart + 4096 : cursor);
}

export function redact(
  input: string,
  options: boolean | RedactOptions = false,
): string {
  const pii =
    typeof options === "boolean"
      ? options
      : Boolean(options?.pii ?? options?.redactPii ?? false);

  let out = redactPem(input);
  out = out.replace(
    /\bPuTTY-User-Key-File-[^\r\n]*(?:\r?\n(?:[A-Za-z][A-Za-z -]*: [^\r\n]*|[A-Za-z0-9+/=]+)(?=\r?\n|$)){0,256}/g,
    REDACTED,
  );

  // Authorization: Bearer <token>
  out = out.replace(
    /(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
    `$1${REDACTED}`,
  );

  // URL basic auth: scheme://user:pass@host
  out = out.replace(
    /(?<![A-Za-z0-9+.-])([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g,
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

  // npm tokens
  out = out.replace(/\bnpm_[A-Za-z0-9]{36,}/g, REDACTED);

  // AWS access keys
  out = out.replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED);

  out = out.replace(
    /(\bAWS_SECRET_ACCESS_KEY\s*[:=]\s*)['"]?[A-Za-z0-9/+=]{20,}['"]?/gi,
    `$1${REDACTED}`,
  );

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
  const root = expandTilde(vault);
  const file = path.join(root, ".vaultmemignore");
  try {
    if (fs.lstatSync(root).isSymbolicLink() || !fs.lstatSync(file).isFile()) return [];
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

    let pattern = trimmed.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!pattern || pattern.length > 1024) continue;
    const anchored = pattern.startsWith("/") || pattern.includes("/");
    pattern = pattern.replace(/^\/+/, "");
    if (matchesGlob(rel, pattern, anchored)) return true;
  }

  return false;
}
