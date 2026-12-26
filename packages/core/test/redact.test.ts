import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isIgnored, loadIgnorePatterns, redact } from "../src/redact.js";

describe("redact", () => {
  it("masks API keys, GitHub tokens, AWS keys, JWT, PEM, and Bearer headers", () => {
    const raw = [
      "openai=sk-1234567890abcdefghijklmnop",
      "gh=ghp_1234567890abcdefghij1234567890",
      "aws=AKIAIOSFODNN7EXAMPLE",
      "jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      "Authorization: Bearer super_secret_token_value_123",
      "postgres://admin:superpass@db.example.com/app",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
    ].join("\n");

    const out = redact(raw);
    expect(out).not.toContain("sk-1234567890");
    expect(out).not.toContain("ghp_1234567890");
    expect(out).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(out).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(out).not.toContain("super_secret_token_value_123");
    expect(out).not.toContain("superpass");
    expect(out).not.toContain("MIIEowIBAAKCAQEA");
  });

  it("redacts npm, AWS secret assignments, PuTTY, and truncated PEM keys", () => {
    const npm = `npm_${"a".repeat(36)}`;
    const aws = "secretExampleAccessKey12345";
    const raw = [
      npm,
      `AWS_SECRET_ACCESS_KEY="${aws}"`,
      "PuTTY-User-Key-File-3: ssh-rsa",
      "Private-Lines: 1",
      "PuTTYSecretBase64=",
      "Private-MAC: abc123",
      "-----BEGIN PRIVATE KEY-----",
      "IncompletePemSecret",
    ].join("\n");
    const result = redact(raw);
    for (const secret of [npm, aws, "PuTTYSecretBase64", "IncompletePemSecret"]) {
      expect(result).not.toContain(secret);
    }
  });

  it("matches globstars and ignores nonmatching wildcard-heavy patterns", () => {
    expect(isIgnored("wiki/private/note.md", ["wiki/**/private/"])).toBe(true);
    expect(isIgnored("wiki/one/two/private/note.md", ["wiki/**/private/"])).toBe(true);
    expect(isIgnored("wiki/notprivate/note.md", ["wiki/**/private/"])).toBe(false);
    expect(isIgnored(`${"a".repeat(256)}.md`, [`${"*a".repeat(100)}b.md`])).toBe(false);
  });

  it("loads and matches .vaultmemignore patterns", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-ign-"));
    try {
      fs.writeFileSync(
        path.join(dir, ".vaultmemignore"),
        "# comment\nprivate/\n*.secret.md\n",
        "utf8",
      );
      const patterns = loadIgnorePatterns(dir);
      expect(isIgnored("wiki/private/note.md", patterns)).toBe(true);
      expect(isIgnored("wiki/notes/my.secret.md", patterns)).toBe(true);
      expect(isIgnored("wiki/concepts/public.md", patterns)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
