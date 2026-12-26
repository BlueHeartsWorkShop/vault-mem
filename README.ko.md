# vault-mem

로컬 우선 LLM 위키 & 하이브리드 메모리 라이브러리입니다. Obsidian 호환 마크다운 볼트, SQLite FTS5 + 벡터 하이브리드 검색, MCP 서버, 통합 모니터 대시보드(`@blueheart0/vault-mem-monitor`), Rust 네이티브 CLI(`vault-mem-mcp`)를 단일 모노레포로 제공합니다.

[English README](README.md)

## 주요 기능

- **0-config 키워드 검색**: 임베딩 모델이 없어도 SQLite FTS5(`WAL` + `PRAGMA user_version` 마이그레이션)로 즉시 동작합니다. OpenAI 호환 또는 Ollama 임베딩 엔드포인트를 연결하면 자동으로 RRF 하이브리드 검색으로 확장됩니다.
- **다국어 토크나이저**: 영문, 한국어(조사·어미 스테밍 + 음절 바이그램), CJK 스크립트를 자동 분리해 인덱싱합니다.
- **프로바이더·수집기 플러그인화**: OpenAI 호환 API(`Bearer` 인증 지원), Ollama, Claude Code `.jsonl`, Antigravity 세션 로그, 일반 마크다운 폴더 수집기를 설정으로 켜고 끌 수 있습니다.
- **크로스 플랫폼 스케줄러**: macOS(`launchd`), Linux(`systemd --user`), Windows(`schtasks`) 어댑터를 제공합니다.
- **통합 Vault Monitor (`@blueheart0/vault-mem-monitor`)**: 단일 소스에서 MCP App 번들(`dashboard.html` + Claude/Antigravity 매니페스트)와 `127.0.0.1` 전용 로컬 웹 대시보드를 함께 빌드합니다.
- **보안 마스킹**: API 키, GitHub/AWS/Google/Slack 토큰, JWT, PEM 개인 키, Bearer 헤더, URL 기본 인증 및 `.vaultmemignore`를 지원합니다.

## 빠른 시작 (3분)

```bash
pnpm install
pnpm build
node packages/cli/dist/cli.mjs init --vault ~/vault-mem --locale ko
node packages/cli/dist/cli.mjs index
node packages/cli/dist/cli.mjs search "아키텍처 결정"
node packages/cli/dist/cli.mjs monitor --port 4173
```

## 문서

- [설정 레퍼런스](docs/configuration.md)
- [기존 llm-wiki에서 마이그레이션](docs/migration-from-llm-wiki.md)

## 라이선스

MIT
