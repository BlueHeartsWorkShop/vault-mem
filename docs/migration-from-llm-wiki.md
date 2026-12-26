# Migrating from Legacy `llm-wiki`

If you previously used a personal `llm-wiki` vault:

1. Point `VAULT_MEM_VAULT` (or `~/.config/vault-mem/config.json`) at your existing vault directory.
2. Run `vault-mem index` to build the new `.vault-mem/search.db` (schema v1 with `WAL` and `meta` tracking).
3. Remove old launchd/cron jobs referencing legacy scripts and install the new scheduler with `vault-mem schedule install`.
4. Register the new MCP server with `vault-mem setup claude` (or `antigravity` / `cursor`).

Your existing `wiki/**/*.md` and `raw/**/*.md` files are preserved without modification.
