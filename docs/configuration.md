# Configuration Reference

`vault-mem` reads JSON config from:

1. `VAULT_MEM_CONFIG` environment variable
2. `$XDG_CONFIG_HOME/vault-mem/config.json`
3. `~/.config/vault-mem/config.json`

## Example `config.json`

```json
{
  "vault": "~/vault-mem",
  "locale": "en",
  "tokenizer": "auto",
  "llm": {
    "provider": "openai-compatible",
    "url": "http://127.0.0.1:11434/v1",
    "model": "qwen2.5:7b",
    "apiKeyEnv": "OPENAI_API_KEY"
  },
  "embed": {
    "enabled": false,
    "provider": "openai-compatible",
    "url": "http://127.0.0.1:11434/v1",
    "model": "nomic-embed-text",
    "minSimilarity": 0.42
  },
  "ingestors": {
    "claudeCode": true,
    "antigravity": true,
    "markdownDirs": []
  },
  "pipeline": {
    "nightHour": 3,
    "weekHour": 4,
    "gitAutoCommit": false,
    "gitAutoPush": false
  },
  "scheduler": {
    "label": "dev.vault-mem.tick",
    "intervalSeconds": 900
  }
}
```

## Environment Variable Overrides

- `VAULT_MEM_VAULT`
- `VAULT_MEM_LOCALE` (`en` | `ko`)
- `VAULT_MEM_LLM_URL`, `VAULT_MEM_LLM_MODEL`, `VAULT_MEM_LLM_API_KEY`
- `VAULT_MEM_EMBED_ENABLED` (`true` | `false`), `VAULT_MEM_EMBED_URL`, `VAULT_MEM_EMBED_MODEL`, `VAULT_MEM_EMBED_API_KEY`
