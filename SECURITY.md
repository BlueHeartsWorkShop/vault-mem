# Security Policy

## Supported versions

| Version | Security updates |
| --- | --- |
| 0.1.x | Supported |

## Security model

- **Loopback Monitor.** The web Monitor defaults to `127.0.0.1` and accepts only loopback bind addresses. It validates the HTTP `Host` header and, when present, requires a loopback `Origin` that matches `Host`. Set `VAULT_MEM_MONITOR_TOKEN` to require `Authorization: Bearer <token>` on `/api/` requests.
- **Secret redaction and exclusions.** Ingestion and note-writing paths redact common credential patterns, including API keys, tokens, and PEM private keys. A `.vaultmemignore` file at the vault root excludes matching paths from Markdown indexing and automatic Git staging and commits. Supply provider credentials through environment variables, using `apiKeyEnv` to reference them in configuration.
- **Vault path checks.** Vault file operations check path containment and reject symlink components. SQLite checks cover the search database and its WAL and SHM sidecar files. Compiled page paths are restricted to Markdown files under `wiki/`.
- **Git commit isolation.** Automatic Git commits are disabled by default. When enabled, the pipeline supplies selected, non-excluded vault paths to Git so that unrelated staged changes stay out of the commit.
- **Note overwrite protection.** Session promotion adds a numeric suffix when a filename is already taken. Compilation merges content into existing wiki pages and skips pages marked as superseded. The `vault_note` MCP tool appends to a same-day inbox note with the same title slug.

## Reporting a vulnerability

Submit a private report through [GitHub Security Advisories](https://github.com/BlueHeartsWorkShop/vault-mem/security/advisories/new). Include the affected package and version, the impact, and enough detail to reproduce the issue with redacted sample data. Keep vulnerability details and any proof of concept in the private report while maintainers investigate.

If GitHub's private reporting form is unavailable, open an issue asking for a private reporting channel and omit the vulnerability details. [GitHub's private reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)
