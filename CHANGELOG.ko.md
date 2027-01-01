# 변경 이력

[English](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CHANGELOG.md)

vault-mem의 주요 변경 사항을 기록합니다. [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) 형식과 [시맨틱 버전 관리](https://semver.org/lang/ko/spec/v2.0.0.html)를 따릅니다.

## [Unreleased]

## [0.10.0] - 2026-12-31

### 추가

- **스코프 검색 필터 & 프로젝트 부스트**: `--project`, `--category`, `--tag`, `--since <YYYY-MM-DD>` 필터와 Git 루트 기반 자동 프로젝트 부스트(`search.projectBoost`, `--no-project-boost`)를 SQLite 스키마 v2+, TS CLI/MCP, Rust CLI/MCP, Monitor 검색 검사기에 추가했습니다.
- **SQLite 위키링크 그래프 & 백링크**: 위키링크와 `superseded_by` 참조를 추적하는 스키마 v3 `links` 테이블, `page --links` / `raw` / JSON 링크 메타데이터, Monitor 탐색기 연결 문서 패널, 제한적 `compile` 에이전트 `get_backlinks` 도구를 추가했습니다.
- **시간축 유효성 & 최신성 감쇠**: 스키마 v4 `valid_until`, `review_after`, `verified_at` 필드, `lint` 만료·재검토 큐 연결(Monitor 검토 탭 승인 지원), 선택형 카테고리별 `search.recencyDecay`(`--no-recency-decay`)를 추가했습니다.
- **프로그래시브 디스클로저 & 문서 타임라인**: TS CLI, TS MCP, Rust CLI/MCP 패리티로 `search --compact` / `vault_search(compact: true)`(항목당 ~50토큰 스니펫)를 추가하고, `git --follow` 이력·다중 홉 `replaces`/`superseded_by` 계보·날짜 메타·연결 링크를 통합하는 `vault-mem timeline <wiki/path.md>` / `vault_timeline`을 구현했습니다.
- **Core ↔ Archival 오프로드 브릿지**: 코드 펜스를 인식하는 무손실 마크다운 파서, 시크릿·선택형 PII(`ingestors.redactPii`) 마스킹, dry-run 통합 diff 미리보기, `0o600` 원본 백업(`.vault-mem/backups/` Git 스테이징 차단), 원자적 포인터 교체, 검색 색인 갱신, `--restore <backup-file>` 복원을 갖춘 `vault-mem offload <file>`을 추가했습니다.
- **지식 공백 추적 & 선택형 검색 리랭커**: 스키마 v5 `search_gaps` 테이블(`vault-mem gaps`, Monitor 개요 Knowledge Gaps 카드, `status` 요약)과 opt-in `search.rerank`(`llm`/`http` 프로바이더, fail-open 폴백, 볼트 재정의 시크릿 격리, `--rerank`/`--no-rerank`, 검색 검사기 `reranked` 배지)를 추가했습니다.

### 변경

- `packages/core/README{,.ko}.md` 및 `packages/monitor/README{,.ko}.md`의 구 개별 설치 안내를 제거하고 통합 `@blueheartsworkshop/vault-mem` 패키지 기준으로 정리했으며, 루트/CLI README를 v0.10.0 기능에 맞게 갱신했습니다.
- `.github/workflows/{ci,pages,release}.yml`을 `actions/checkout@v5`, `actions/setup-node@v5`, Node 24, pnpm 10으로 정렬했습니다(npm OIDC Trusted Publishing 유지).

## [0.9.1] - 2026-12-30

### 추가

- `packages/core/src/search.ts`에 `PendingSupersedeNotice`(`reviewId`, `newRel`, `newTitle`, `confidence`)와 `loadPendingSupersedeMap()`을 추가했습니다. 승인 전까지는 검색 점수를 감점하지 않으면서도, `.vault-mem/pending-reviews.json`의 대기 중인 대체 제안을 활성 검색 결과와 `followedFrom` 대체 결과에 `pendingSupersede`로 부착합니다(`assertInsideVault`, 2 MiB 상한, 심볼릭 링크·손상 JSON 가드, 신뢰도 내림차순 정렬, `newRel` 중복 제거).
- Node CLI(`vault-mem search`), Node MCP(`vault_search`), Rust 네이티브 `vault-mem-mcp`(`search`, `vault_search`) 전반에 `pendingSupersede` 패리티를 맞췄습니다. 텍스트 출력에 `[POSSIBLY SUPERSEDED, PENDING REVIEW -> ...]` 태그를 표시하고 JSON 출력에 `pendingSupersede` 배열을 포함하며, Rust `followedFrom` 경로 패리티 및 단위 테스트(`run_search_followed_from_receives_pending_supersede`)를 추가했습니다.
- **Vault Mem Console**(Monitor UI)에 `pendingSupersede` 검토 연계 UX를 보강했습니다:
  - `SearchTab`: 접히지 않는 경고 `Banner`, 대체 후보 링크, 신뢰도 배지, `검토하기`/`Open review` 직행 버튼, `REPLACES` 배지 및 `replacedBy` 링크.
  - `ExplorerTab`: 좌측 목록 `대체 검토 중` 배지, 우측 상세 경고 `Banner` + 후보 링크 + 신뢰도 + `검토하기` 버튼.
  - `App.tsx` / `i18n.ts`: 대기 검토 자동 로드, `handleOpenReview` 직행 전환, 승인/기각 후 `searchResponse` 경고 즉시 제거(승인 시 검색 재실행), 한·영 라벨 추가.

## [0.9.0] - 2026-12-30

### 변경

- **Vault Mem Console**을 React 19 + Meta Astryx(`@astryxdesign/core`, `@astryxdesign/theme-neutral`, `@stylexjs/stylex` 빌드 전용 `devDependencies` — 공개 `@blueheartsworkshop/vault-mem` 패키지 런타임 의존성 추가 0건)로 전면 리디자인했습니다.
- 기존 단일 `app.ts`를 제거하고 `packages/monitor/src/ui/`를 `App.tsx`, `main.tsx`, `i18n.ts`, `transport.ts`, `host-bridge.css`, `components/{OverviewTab,ReviewsTab,ExplorerTab,SearchTab,ActivityTab,MarkdownView}.tsx`로 모듈화했습니다.
- 라이트/다크 호스트 테마 브릿지와 컨테이너 쿼리 기반 반응형 레이아웃(`420px`/`560px` 사이드패널 검증: 균형 잡힌 2×2 KPI 그리드, 1열 분할 스택, KPI 링크 좌측 정렬, 검색줄 줄바꿈 정리, 말줄임·배지 고정, 활동 타임스탬프 스택)을 적용했습니다.
- 외부 CSS `url()` 및 XSS 없이 단일 인라인 `dist/dashboard.html` 번들(MCP App 10 MiB 한도 이내) 구조를 그대로 유지했습니다.

## [0.8.0] - 2026-12-30

### 추가

- 공개 배포를 단일 `@blueheartsworkshop/vault-mem` npm 패키지로 완전 통합했습니다 (`dist/cli.mjs`, `dist/mcp-server.mjs`, `dist/core.mjs` + `dist/core.d.ts`, `dist/dashboard.html`, `dist/web-server.mjs`, `dist/plugins/{antigravity,claude,codex,orca}/`).
- 1급 CLI 플러그인 관리 명령어 `vault-mem plugin <list|path|install|uninstall> [target] [--dry-run] [--json]`을 추가하고, `vault-mem install` 시 Antigravity 플러그인 자동 설치(`--no-plugin`으로 건너뛰기) 및 `vault-mem uninstall` 시 정리를 연동했습니다.
- 모든 에이전트 플러그인 번들에 경로 중립적인 범용 `vault-mem` 스킬(`skills/vault-mem/SKILL.md`)을 포함했습니다 (CLI 우선 및 통합 MCP 안내).
- `packages/monitor`에서 `registerMonitorTools(server)`를 export해 단일 MCP 서버(`vault-mem mcp`) 프로세스가 지식 도구와 Monitor UI 도구·리소스를 모두 제공하도록 통합했습니다.

### 변경

- 내부 워크스페이스 패키지(`@blueheartsworkshop/vault-mem-core`, `@blueheartsworkshop/vault-mem-monitor`)를 `private: true`로 전환해 릴리스 시 `@blueheartsworkshop/vault-mem` 단일 패키지만 배포되도록 정리했습니다.
- 번들된 에이전트 플러그인 이름을 `vault-mem-monitor`에서 `vault-mem`으로 통합하고, Antigravity 플러그인 설치 시 기존 `vault-mem-monitor`를 자동 정리하도록 개선했습니다.

## [0.7.1] - 2026-12-30

### 추가

- Official MCP Registry 등재 및 소유권 검증을 위해 루트 `server.json`과 `@blueheartsworkshop/vault-mem`의 `mcpName: "io.github.BlueHeartsWorkShop/vault-mem"` 메타데이터를 추가했습니다.
- `.github/workflows/release.yml`에 npm 레지스트리 전파 확인 후 GitHub OIDC(`id-token: write`)와 `mcp-publisher`로 자동 등록하는 `publish-mcp-registry` 잡을 추가했습니다.

## [0.7.0] - 2026-12-30

### 추가

- 공유 `vault-ops.ts` 헬퍼를 통해 Node CLI와 MCP의 기능을 완전히 일치시켰습니다. `vault-mem toc`, `note`, `pages`, `page`, `restore`, `search --full`, `supersede --json`을 제공해 사용자와 에이전트가 모든 기능에서 MCP 또는 CLI를 선택할 수 있습니다.
- 네이티브 Rust `vault-mem-mcp`에 핵심 3개 도구의 동등한 기능을 추가했습니다. 비밀값 마스킹과 심볼릭 링크 경로 탈출 방지를 적용한 MCP(`vault_search`, `vault_index`, `vault_note`) 및 CLI(`search`, `toc`, `note`) 모드를 지원합니다.
- Monitor MCP App 사이드 패널과 루프백 웹 UI가 `vault-mem` CLI `--json` 서브프로세스로 볼트 작업을 수행하도록 얇은 CLI 브리지(`packages/monitor/src/cli-bridge.ts`)를 추가했습니다. `VAULT_MEM_BIN` 실행 파일 재정의와 `VAULT_MEM_MONITOR_TRANSPORT=in-process` 대체 경로를 지원합니다.

### 변경

- 순수 상태 조회 및 요약 헬퍼(`getVaultStatus`, `formatMarkdownSummary`, `formatLocalTime`)를 `@blueheartsworkshop/vault-mem-core`로 옮겨 `@blueheartsworkshop/vault-mem`과 `@blueheartsworkshop/vault-mem-monitor` 사이의 순환 의존성을 제거했습니다.
- `vault-mem supersede`를 Monitor 동작에 맞춰 검토 작업 잠금 및 위키·검색 인덱스 자동 갱신을 적용하고, `vault-mem lint --report`에도 작업 잠금 보호를 추가했습니다.
- MCP ↔ CLI 기능 비교표와 얇은 CLI 브리지 아키텍처 설명을 한·영 CLI, MCP 및 Monitor 문서에 반영했습니다.

## [0.6.1] - 2026-12-30

### 추가

- 멀티 엔드포인트 LLM 폴백 체인에 후보별 `maxRetries`(기본값 `0`) 재시도 루프와 채팅 전용 `enableTimeout`(기본값 `true`, 접근성 프로브는 고정 타임아웃 유지) 옵션을 추가했습니다.
- VitePress 문서 사이트에 인터랙티브 Mermaid 다이어그램 확대·이동 라이트박스 모달과 실시간 워크스루 스크린샷을 포함한 한·영 모니터·플러그인 전용 가이드(`docs/monitor.md`, `docs/monitor.ko.md`)를 추가했습니다.

### 변경

- 폴백 `timeoutMs`의 하드코딩된 5,000ms 기본값을 제거해, 생략 시 `llm.timeoutMs`(기본값 120,000ms)를 상속하도록 변경했습니다.
- Rust `vault-mem-mcp`의 볼트별 `vault-mem.yaml` 재정의 허용 목록에 `pipeline.compileMode`와 `pipeline.compileMaxSteps`를 추가해 Node CLI와 동작을 일치시켰습니다.

### 보안

- 제한 도구 루프 에이전트의 `read_page`(`compile-agent.ts`)와 검토 페이지 읽기(`review.ts`)에 `.vaultmemignore` 검사를 적용했습니다.

### 수정

- `ConfigTestDir::new()`의 임시 디렉터리 이름에 원자적 시퀀스 접미사를 추가해 Rust 병렬 테스트 경쟁 조건을 해소했습니다.

## [0.6.0] - 2026-12-30

### 추가

- `compile`에 의존성 없는 선택형 제한 도구 루프(bounded tool-loop) 에이전트 모드를 추가했습니다. `packages/core/src/pipeline/compile-agent.ts`의 `runBoundedCompileLoop`은 로컬 FTS5를 사용하는 읽기 전용 `search_wiki`와 볼트 경로 검증·비밀값 마스킹·3,500자 제한을 적용한 `read_page` 도구를 제공합니다.
- 루프 가드레일을 추가했습니다. `compileMaxSteps`(`1..6`, 기본값 `3`), 중복 도구 호출 제거, `<untrusted_source>` 및 `<vault_context>` 태그 이스케이프, 최종 단계의 강제 `pages` JSON 스키마 수렴을 지원합니다.
- 선언형 설정과 볼트별 재정의를 추가했습니다. `pipeline.compileMode`(`single` | `agent`, 기본값 `single`)와 `pipeline.compileMaxSteps`(`1..6`, 기본값 `3`)를 `schemas/config.schema.json`과 동기화했습니다.
- `vault-mem compile [--agent | --single] [--max-steps <1..6>]`과 도구 호출 횟수 표시를 추가하고, compile 이벤트 telemetry에 `mode`와 `toolCalls`를 포함했습니다.

## [0.5.0] - 2026-12-29

### 추가

- `llm.fallbacks[]`로 기기 종류에 관계없이 여러 LLM 엔드포인트를 우선순위대로 구성할 수 있습니다. `openai-compatible`과 `ollama`를 함께 사용하고 각 엔드포인트에 `id`, `enabled`, `timeoutMs`, `maxInputChars`, `apiKeyEnv` 또는 `apiKey`를 지정할 수 있습니다.
- 같은 후보에 대한 동시 접근성 확인 요청이 진행 중인 프로브를 공유해 요청 집중을 방지합니다. 실패한 프로브는 별도 TTL인 60초 동안 캐시하며, 채팅 실패 시 `llm.cooldownMs`를 후보별로 적용합니다. `chatJson()`은 잘못된 JSON을 받으면 같은 후보에 요청을 반복하지 않고 다음 후보로 넘어갑니다.
- 모니터 UI와 CLI 상태가 체인의 엔드포인트별 상태(온라인, 모델 없음, 재시도 대기, 오프라인)를 영어와 한국어로 표시합니다.

### 변경

- 기존 `llm.fallbackUrl`, `llm.fallbackModel`, `VAULT_MEM_LLM_FALLBACK_URL` 설정을 계속 지원합니다. 기존 방식의 후보는 새 목록 뒤에 추가되며 중복 대상은 제거됩니다.

### 보안

- 출처(origin)별로 API 키를 분리하고, 명시적인 `apiKey: ""`로 키 상속을 끌 수 있습니다. 대체 엔드포인트 URL은 HTTP(S)만 허용합니다. 볼트별 `vault-mem.yaml`의 허용 목록은 엔드포인트와 인증 정보의 재정의를 차단해 SSRF 방어 경계를 유지합니다.
- `redactConfigSecrets()`, `formatConfigYaml()`, `health()`, `chain[]`을 포함한 설정 및 상태 출력과 오류 문자열에서 URL 인증 정보와 Bearer 토큰을 가립니다.

## [0.4.1] - 2026-12-29

### 변경

- GitHub Pages(VitePress) 홈과 탐색 메뉴에 선언형 YAML 설정을 소개하고 설정 가이드를 연결했습니다.
- 아키텍처 문서에 JSON Schema 경로, 설정 파일 우선순위, 볼트별 재정의 허용 목록과 파일 보안 규칙을 추가했습니다.
- npm 패키지의 영어·한국어 README에 선언형 YAML 설정, CLI 명령 및 core 설정 API를 문서화하고 한국어 문서 링크를 수정했습니다.

## [0.4.0] - 2026-12-29

### 추가

- 선언형 YAML 설정을 추가했습니다. 파일 검색 우선순위는 `config.yaml` → `config.yml` → `config.json`이며, `vault-mem.yaml`에서 볼트별로 허용된 설정을 재정의할 수 있습니다.
- `schemas/config.schema.json`에 JSON Schema를 추가하고, `vault-mem config`에 `path`, `show`, `migrate`, `init-vault`, `schema` 하위 명령을 추가했습니다.
- Rust 바이너리도 Node CLI와 동일한 파일 우선순위로 YAML 설정과 볼트별 재정의를 지원합니다.

### 변경

- `vault-mem init`과 `vault-mem install`은 새 설정을 기본적으로 `config.yaml`에 저장합니다. 기존 `config.json` 파일도 계속 완전히 지원합니다.

### 보안

- 두 CLI는 엄격한 볼트별 설정 허용 목록을 적용해 `vault`, `scheduler`, 공급자 엔드포인트와 API 키, `ingestors.markdownDirs`, `pipeline.gitAutoCommit`, `pipeline.gitAutoPush` 같은 권한이 필요한 설정의 재정의를 차단합니다.
- 심볼릭 링크를 거부하고 검사와 사용 사이의 경쟁 조건(TOCTOU)을 완화했습니다. 설정 파일 크기는 1 MiB로 제한하며 YAML 별칭 확장도 제한합니다.
- 설정 파일과 디렉터리 권한을 각각 `0600`과 `0700`으로 강화했습니다.
- `vault-mem config show`에서 URL의 사용자 인증 정보(userinfo)와 API 키를 가립니다.
- `--config`를 지정한 제거 작업을 기본 설치에서 격리했습니다.

## [0.3.0] - 2026-12-29

### 추가

- `listPendingReviews()`(`packages/core/src/pipeline/review.ts`) 조회 시점에 과거 vs 새 문서 차이점(`comparison`: 요약 대조, 추가/제거 섹션 헤딩, 태그 변화, 분량·갱신일·카테고리)과 `contentDiff`를 실시간 첨부하고, 모니터 검토 탭에 **본문 비교 | 프런트매터 적용** 토글을 추가했습니다.
- 읽기 우선(Reading-First) 볼트 탐색기 재설계: `innerHTML` 없는 순수 DOM 마크다운 읽기 모드(`읽기 | 원문` 토글 및 클릭 가능한 `[[wikilink]]`), 원클릭 경로 복사, 필터 결과 카운터·초기화, 접이식 프런트매터·상태 관리, 대체된 문서 상단 복원 배너를 추가했습니다.
- 개요·검색·활동 UX 고도화: 클릭 가능한 KPI 타일(`페이지`·`대체됨`·`검토 대기`) 및 카테고리 범례 필터, 상태 도트 기반 시스템 상태 그리드, 설명이 포함된 빠른 작업 타일, 중앙 정렬 검토 빈 상태 카드, 검색 결과 상대 일치도(`%`) 배지, 상태 도트·수직선 타임라인 및 출력 복사 버튼, `/` 검색 포커스 단축키, 닫기 가능한 토스트를 적용했습니다.

### 수정

- `360px` 사이드패널부터 `1100px` 와이드 뷰포트까지 5개 탭 전반의 가로 오버플로우를 0건으로 해소하고, `560px` 이하 분할 Diff 스택, 단일 행 스크롤 탭바 및 비색상 활성 지표(WCAG 1.4.1), `prefers-reduced-motion` 대응을 적용했습니다.

## [0.2.5] - 2026-12-29

### 수정

- `acquireJobLock`(`packages/core/src/pipeline/lock.ts`)에서 `fs.renameSync`가 `EPERM`/`EACCES`를 던지더라도 대상 `dir`이 이미 존재하면 기존 락 충돌로 간주해 복구 루프로 진입하도록 수정하고(Windows NTFS 대응), 대상이 없을 때의 실제 권한 오류는 그대로 다시 던지도록 보존했습니다.
- `packages/core/test/audit-round1.test.ts`의 POSIX `0o600` 권한 비트 단언에 `process.platform !== "win32"` 가드를 추가하고, Windows `EPERM`/`EACCES` 충돌 복구 및 미존재 시 rethrow 시뮬레이션 회귀 테스트를 추가했습니다.

## [0.2.4] - 2026-12-28

### 수정

- 손상되었거나 비어 있거나 불필요한 파일만 남은 `.vault-mem/job.lock/` 디렉터리를 활성 락 침범 TOCTOU 경합 없이 안전하게 회수하도록 수정했습니다(`cleanCorruptOrJunkEntries` + 원자적 `rmdirSync`).
- `runMonitorAction`(`sync`/`index`/`lint`)과 CLI `index`/`sync`에서도 `job.lock`을 획득하고, `runNightly`/`runAutoPromote`가 경합 시 `busy: true`를 반환해 모니터 HTTP가 `409 Conflict`를 응답하도록 수정했습니다.
- 공용 `writeAtomically`, `parseTags`, `updateFrontmatter` 헬퍼를 `packages/core/src/vault.ts`로 추출해 설정, 파이프라인 상태, 이벤트, 위키 인덱스, `compile`, `runner`, `review`, `vault_note`, `setup.ts` 전반에 적용하여 부분 쓰기와 YAML `tags` 목록 손상을 방지했습니다.
- `resolveReplacement`에서 SQL `LIKE` 와일드카드(`%`, `_`, `\`)를 이스케이프하고 정확한 `rel` 일치가 파일명 폴백보다 우선하도록 정렬했습니다.
- `getDbStats`(`statSync` 이전 `assertInsideVault` 검증), `supersedePage`(`supersededBy` 제어 문자/경로 탈출 거부), `parseFrontmatter`(`Object.create(null)` + 블록 리스트 `tags`), `formatFrontmatter`(잘못된 키 거부, `\r` 이스케이프), `promote`(`<untrusted_source>` 프롬프트 인젝션 방어), `setupAgent`(평문 객체 검증, 백업 실패 시 중단)를 강화했습니다.
- `ClaudeCodeIngestor.readTurns`에서 마지막 미응답 사용자 턴을 플러시(`limit` 준수)하고, `readVaultPage`가 `ENOENT` 시 `null`을 반환(`GET /api/page`는 `404`)하도록 맞췄으며, `dashboard.html`에 `Content-Security-Policy` 및 `Cache-Control: no-store` 헤더를 추가하고, `packages/monitor` 빌드를 정리 + `--emitDeclarationOnly`로 전환(불필요한 `dist/ui/app.js`·`*.map` 제거)했으며, `BOOLEAN_FLAGS`에 `"report"`를 추가했습니다.
- 일반 `buildIndex` 로그 레벨을 `"warn"`에서 `"info"`로 수정하고, `vault_search`의 `, best similarity ...` 출력을 `hybrid` 모드로 제한했습니다.

### 문서

- 영문/국문 `cli-and-mcp`, `configuration`, `architecture` 문서를 v0.2.4 CLI 명령, MCP 도구, 모니터 HTTP 라우트, `pipeline.*` 설정 기본값/타입, 락 동작과 일치하도록 동기화했습니다.

## [0.2.3] - 2026-12-28

### 추가

- `pipeline.supersedeMode`(기본 `"review"` / `"auto"`), supersede 검토 큐(`vault-mem review list|approve|dismiss`), `wiki-index.ts`, 백업 안전 TOML 편집을 지원하는 `codex` / `orca` setup 대상을 추가했습니다.
- 대기 중인 supersede 검토, 위키 페이지 탐색, 페이지 복원/대체 처리를 위한 모니터 대시보드 UI 및 MCP/HTTP 엔드포인트를 확장했습니다.

### 수정

- `listPendingReviews`에서 `fs.existsSync` 호출 전에 `requireWikiPath` 및 `assertInsideVault`를 검증하고, 만료 항목 정리 전 `review` 락을 획득해 최신 큐를 다시 읽도록 수정했습니다.
- `vault-mem review approve|dismiss|--all`에서 반환값의 `ok` 필드를 검사하고 실패 시 `process.exitCode = 1`을 설정하도록 수정했습니다.
- `CHANGELOG.ko.md`의 언어 전환 링크를 절대 GitHub URL로 변경했습니다.

## [0.2.2] - 2026-12-27

### 추가

- 하이브리드/키워드 검색(TypeScript 코어 및 Rust 동반 CLI/MCP)에 `superseded_by` 자동 팔로우를 추가했습니다. 대체된(superseded) 구 문서가 매칭되면 활성 대체 문서를 상위에 자동 노출하고 `[REPLACES <구 문서>]` 배너(JSON에서는 `followedFrom`)와 `[SUPERSEDED -> <대체 문서>]` 경고를 함께 표시합니다.
- CLI `--exclude-superseded` 플래그와 MCP `vault_search`의 `includeSuperseded: false` 옵션을 추가해, 구 문서는 제외하면서도 자동 팔로우된 활성 대체 문서는 그대로 반환할 수 있습니다.
- `compile()` 단계에서 새 결정이 기존 위키 페이지를 대체할 때 자동으로 `supersedes`를 마킹하도록 개선했습니다.

### 수정

- TypeScript와 Rust 검색 리졸버 양쪽에서 Obsidian 위키링크 형식의 `superseded_by` 값(`[[target|별칭]]`, `[[path/target#헤딩|별칭]]`, 따옴표 포함)을 정규화하도록 수정해 실제 Obsidian 볼트에서도 대체 문서 자동 팔로우가 정상 동작합니다.

## [0.2.1] - 2026-12-27

### 추가

- `vault-mem install`에 `--pull-ollama`(선택 옵션 `--ollama-model`, `--ollama-embed`)를 추가했습니다. 권장 Ollama LLM 및 임베딩 모델(`qwen2.5:7b`, `nomic-embed-text`)을 받아 자동으로 연결합니다. 설치 출력에 LLM 및 임베딩 모델의 감지됨/받음/기존/없음 상태를 표시하며, 로컬 모델이 없으면 빠른 설정 안내를 보여줍니다.

### 수정

- `LaunchdScheduler.uninstall()`에서 `launchctl bootout` 호출을 보호해, plist가 없는 사용자 지정 HOME 환경의 제거 시 무관한 호스트 `launchd` 작업이 언로드되지 않도록 수정했습니다.

## [0.2.0] - 2026-12-27

### 추가

- `npx @blueheartsworkshop/vault-mem install` 또는 `install.sh`로 한 줄 설치를 지원합니다(`--dry-run`으로 미리보기 가능). 지원 에이전트에 vault-mem MCP 항목을 등록하고 스케줄러를 설정합니다.
- `vault-mem uninstall` 또는 `uninstall.sh`로 간편하게 제거할 수 있습니다(`--dry-run`으로 미리보기 가능). MCP 항목, 스케줄러, 래퍼, CLI를 제거하며 사용자의 Markdown 노트는 보존합니다.

### 변경

- macOS `launchd` 작업 `dev.vault-mem.tick`이 `~/Library/Application Support/vault-mem/vault-mem` 래퍼를 실행하도록 변경되어, macOS 로그인 항목에 `node` 대신 `vault-mem`이 표시됩니다.

## [0.1.6] - 2026-12-27

### 추가

- `vault-mem tick`에 임계치 기반 주간 자동 자산화(`auto-promote`)를 추가했습니다. 미승격 턴 수가 `pipeline.autoPromoteThreshold`(기본 `30`, `0`이면 비활성)에 도달하면 `pipeline.autoPromoteCooldownMinutes`(기본 `60`분) 쿨다운과 `schedule.autoPromote` 상태를 확인해 자동으로 `promote → compile → sync`를 수행합니다.

### 수정

- `compile()`에서 각 소스 파일 컴파일 직후 `compiledSources`를 증분 저장하도록 개선해, 후반 파일 LLM 타임아웃 발생 시에도 앞서 완료된 파일의 컴파일 상태가 유지되도록 수정했습니다.

## [0.1.5] - 2026-12-27

### 추가

- Vault Mem Monitor 대시보드에 영문/한글(`en`/`ko`) 다국어 지원, 호스트·브라우저 로케일 자동 감지(`localStorage` → `hostContext.locale` → `status.locale` → `navigator.language`), 헤더 **EN / KO** 언어 전환 토글을 추가했습니다.

## [0.1.4] - 2026-12-27

### 추가

- Antigravity MCP App 사이드 패널(`aux_pane`)·전역 사이드바(`global`) 진입점, `assets/logo.svg` 플러그인 아이콘, `suggestedPrompts`, `author` 메타데이터를 추가해 경고 없이 네이티브로 표시되도록 개선했습니다.
- Antigravity 호스트 테마 연동(`applyDocumentTheme`·`applyHostStyleVariables`), 헤더·섹션 SVG 아이콘, 상태별 헬스 배너, 모델·스케줄 칩, 카테고리 분포 바·범례, 미컴파일 접이식 목록, 이벤트/Git 커밋 탭 로그, 자동 폴링을 갖춘 대시보드 UI로 전면 개편했습니다.

### 변경

- Antigravity `mcp_config.json` 서버 키를 `"monitor"`로 단축해 strict 검증 경고를 해소하고, `open_vault_monitor`·`vault_status_snapshot` 응답에 `structuredContent`를 포함했습니다.

## [0.1.3] - 2026-12-27

### 변경

- GitHub 저장소를 `BlueHeartsWorkShop` 조직(`https://github.com/BlueHeartsWorkShop/vault-mem`)으로 이전하고, npm 배포 패키지를 `@blueheartsworkshop` 스코프(`@blueheartsworkshop/vault-mem`, `@blueheartsworkshop/vault-mem-core`, `@blueheartsworkshop/vault-mem-monitor`)로 전환했습니다.

## [0.1.2] - 2026-12-27

### 추가

- 루트 문서, `docs/` 가이드(`getting-started`, `cli-and-mcp`, `configuration`, `architecture`, `releasing`), 패키지별 README에 영문·한국어 오픈소스 문서를 완비하고 npm 패키지 검색 키워드를 추가했습니다. ([`2272efa`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/2272efa))
- `VAULT_MEM_MONITOR_TOKEN`이 설정된 경우 Monitor 웹 대시보드에서 토큰을 입력·전송하고 지울 수 있는 인증 UI(`sessionStorage` 저장)를 추가했습니다.

### 수정

- `compile --dry-run`이 설정된 LLM 프로바이더를 호출하거나 파일을 쓰거나 파이프라인 락을 잡지 않고 대상 `raw/` 파일 목록만 출력하도록 수정했습니다.
- `tokenizer` 설정값(`auto`, `en`/`latin`, `ko`, `cjk`)이 실제 FTS5 토큰화에 반영되며, 모드가 바뀌면 임베딩을 유지한 채 키워드 인덱스만 자동 재구축하도록 수정했습니다.
- `vault-mem init`이 `--vault <dir>` 외에 위치 인자(`vault-mem init [dir]`)도 받을 수 있도록 개선하고, 생성되는 `VAULT.md` 안내를 `--vault <dir>` 기준으로 정리했습니다.

## [0.1.1] - 2026-12-27

### 변경

- 배포하는 패키지 이름에 `@blueheart0` 스코프를 적용했습니다. CLI에 번들로 포함되는 의존성은 개발 의존성으로 선언했습니다. ([`cf038c3`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/cf038c3))
- npm 배포 작업이 GitHub Actions의 `npm` 환경에서 실행됩니다. npm 패키지, Rust 크레이트, MCP 서버, Monitor App의 버전을 `0.1.1`로 맞췄습니다. ([`2f2413f`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/2f2413f))

### 수정

- 스케줄러는 작업을 등록하기 전에 Node.js 실행 파일과 CLI 스크립트의 심볼릭 링크를 해석해 실제 경로를 사용합니다. Antigravity Monitor 매니페스트는 `PLUGIN_ROOT`로 번들에 포함된 서버를 찾습니다. ([`d0fccdb`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/d0fccdb))

## [0.1.0] - 2026-12-26

### 추가

- TypeScript CLI와 stdio MCP 서버, Markdown 볼트, SQLite FTS5 및 선택적 벡터 검색, 수집 및 예약 작업 파이프라인을 처음 공개했습니다. ([`d900d05`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/d900d05))
- MCP Apps와 로컬 웹에서 사용할 Monitor 대시보드, 그리고 같은 SQLite 인덱스를 검색하는 Rust 네이티브 바이너리를 추가했습니다. ([`d900d05`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/d900d05))
- npm 및 crates.io 패키지와 macOS Apple Silicon, Linux x86_64, Windows x86_64용 네이티브 압축 파일의 릴리스 과정을 자동화했습니다. ([`fcf30f2`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/ce37180), [`9dbb299`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/9dbb299))

### 보안

- 볼트 경로 및 SQLite 심볼릭 링크 검사를 추가하고, 비밀값 마스킹 범위를 넓혔으며, Monitor의 Host 및 Origin 검사를 강화했습니다. ([`fcf30f2`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/ce37180))
- 선택적 Monitor API 토큰 인증을 추가하고, 자동 Git 커밋을 선택된 볼트 경로로 제한했으며, 파이프라인에서 파일 이름이 겹칠 때 기존 노트를 보호합니다. ([`9034d84`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/9034d84))

[Unreleased]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.10.0...HEAD
[0.10.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.9.1...v0.10.0
[0.9.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.5...v0.3.0
[0.2.5]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.6...v0.2.0
[0.1.6]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/BlueHeartsWorkShop/vault-mem/releases/tag/v0.1.0
