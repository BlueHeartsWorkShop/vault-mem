# Security Policy

## Reporting a Vulnerability

Please report security issues privately via GitHub Security Advisories instead of opening a public issue.

## Built-in Protections

- The standalone monitor web server binds strictly to `127.0.0.1` and validates the `Origin` header to mitigate CSRF/DNS-rebinding attacks.
- `redact()` scrubs common secret formats before persisting session notes.
- API keys should be supplied via environment variables (`apiKeyEnv`) rather than committed config files.
