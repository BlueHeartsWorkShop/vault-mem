# 변경 이력

[English](./CHANGELOG.md)

vault-mem의 주요 변경 사항을 기록합니다. [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) 형식과 [시맨틱 버전 관리](https://semver.org/lang/ko/spec/v2.0.0.html)를 따릅니다.

## [Unreleased]

## [0.1.1] - 2026-12-27

### 변경

- 배포하는 패키지 이름에 `@blueheart0` 스코프를 적용했습니다. CLI에 번들로 포함되는 의존성은 개발 의존성으로 선언했습니다. ([`cf038c3`](https://github.com/blueheart0/vault-mem/commit/cf038c3))
- npm 배포 작업이 GitHub Actions의 `npm` 환경에서 실행됩니다. npm 패키지, Rust 크레이트, MCP 서버, Monitor App의 버전을 `0.1.1`로 맞췄습니다. ([`2f2413f`](https://github.com/blueheart0/vault-mem/commit/2f2413f))

### 수정

- 스케줄러는 작업을 등록하기 전에 Node.js 실행 파일과 CLI 스크립트의 심볼릭 링크를 해석해 실제 경로를 사용합니다. Antigravity Monitor 매니페스트는 `PLUGIN_ROOT`로 번들에 포함된 서버를 찾습니다. ([`d0fccdb`](https://github.com/blueheart0/vault-mem/commit/d0fccdb))

## [0.1.0] - 2026-12-26

### 추가

- TypeScript CLI와 stdio MCP 서버, Markdown 볼트, SQLite FTS5 및 선택적 벡터 검색, 수집 및 예약 작업 파이프라인을 처음 공개했습니다. ([`d900d05`](https://github.com/blueheart0/vault-mem/commit/d900d05))
- MCP Apps와 로컬 웹에서 사용할 Monitor 대시보드, 그리고 같은 SQLite 인덱스를 검색하는 Rust 네이티브 바이너리를 추가했습니다. ([`d900d05`](https://github.com/blueheart0/vault-mem/commit/d900d05))
- npm 및 crates.io 패키지와 macOS Apple Silicon, Linux x86_64, Windows x86_64용 네이티브 압축 파일의 릴리스 과정을 자동화했습니다. ([`fcf30f2`](https://github.com/blueheart0/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/blueheart0/vault-mem/commit/ce37180), [`9dbb299`](https://github.com/blueheart0/vault-mem/commit/9dbb299))

### 보안

- 볼트 경로 및 SQLite 심볼릭 링크 검사를 추가하고, 비밀값 마스킹 범위를 넓혔으며, Monitor의 Host 및 Origin 검사를 강화했습니다. ([`fcf30f2`](https://github.com/blueheart0/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/blueheart0/vault-mem/commit/ce37180))
- 선택적 Monitor API 토큰 인증을 추가하고, 자동 Git 커밋을 선택된 볼트 경로로 제한했으며, 파이프라인에서 파일 이름이 겹칠 때 기존 노트를 보호합니다. ([`9034d84`](https://github.com/blueheart0/vault-mem/commit/9034d84))

[Unreleased]: https://github.com/blueheart0/vault-mem/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/blueheart0/vault-mem/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/blueheart0/vault-mem/releases/tag/v0.1.0
