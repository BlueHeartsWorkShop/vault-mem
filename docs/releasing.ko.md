# 릴리스 절차

[English](./releasing.md)

함께 보기: [아키텍처](./architecture.ko.md) · [CONTRIBUTING.md](../CONTRIBUTING.md)

## 버전 관리

[SemVer](https://semver.org/)를 따릅니다. 모든 패키지가 하나의 버전을 공유하며 Git 태그는 `v<버전>` 형식입니다(예: `v1.2.3`).

### 버전 동기화 체크리스트

이를 검사하는 스크립트나 CI 단계가 없으므로 모두 직접 갱신합니다.

| 위치 | 항목 |
| :--- | :--- |
| `package.json` | `version` |
| `packages/core/package.json` | `version` |
| `packages/cli/package.json` | `version` |
| `packages/monitor/package.json` | `version` |
| `crates/vault-mem-cli/Cargo.toml` | `version` |
| `crates/vault-mem-cli/Cargo.lock` | `vault-mem-cli` 항목 (`cargo build`가 갱신) |
| `packages/cli/src/mcp-server.ts` | MCP 서버 `version` |
| `packages/monitor/src/mcp-server.ts` | MCP 서버 `version` |
| `packages/monitor/src/ui/app.ts` | MCP App `version` |
| `packages/monitor/scripts/build.mjs` | 플러그인 매니페스트 `version` 두 곳 |
| `server.json` | `version`, `packages[0].version` |

누락 확인:

```bash
git grep -nF "<이전-버전>" -- ':!pnpm-lock.yaml' ':!crates/vault-mem-cli/Cargo.lock'
```

내부 의존성은 `workspace:*`를 사용하며 publish 시 pnpm이 실제 버전으로 바꿉니다.

## 릴리스 전 점검

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
cargo test --manifest-path crates/vault-mem-cli/Cargo.toml
pnpm -r exec pnpm pack --dry-run
cargo publish --dry-run --manifest-path crates/vault-mem-cli/Cargo.toml
```

추가 확인:

- [ ] 버전 동기화 (위 표)
- [ ] 이번 버전의 `CHANGELOG.md`와 `CHANGELOG.ko.md` 갱신
- [ ] 문서가 실제 동작과 일치하며 두 언어 모두 반영
- [ ] tarball 파일 목록에 의도한 파일만 포함. 비밀정보·개인 경로 없음
- [ ] `main`의 CI 통과

릴리스 워크플로는 `typecheck`와 `cargo test`를 실행하지 않으므로 로컬 점검을 생략하지 마세요. `cargo publish --dry-run`은 깨끗한 작업 트리를 요구하므로 먼저 커밋합니다.

## 태그와 푸시

```bash
git switch main && git pull --ff-only
git tag -a v1.2.3 -m "vault-mem v1.2.3"
git push origin v1.2.3
```

`v*` 태그를 푸시하면 릴리스가 즉시 시작됩니다. npm과 crates.io에 게시한 버전은 덮어쓸 수 없습니다.

## `release.yml` 파이프라인

```
태그 v* 푸시
   └─ build-rust (3개 타깃)
        ├─ github-release
        ├─ publish-npm
        │    └─ publish-mcp-registry
        └─ publish-crates
```

| Job | 단계 |
| :--- | :--- |
| `build-rust` | Linux, macOS, Windows 릴리스 빌드 후 `.tar.gz` / `.zip` 패키징 |
| `github-release` | 압축 파일 3개 첨부. 태그에 `-`가 있으면 prerelease 표시 |
| `publish-npm` | Environment `npm`, Node 24, pnpm 10, OIDC Trusted Publishing. frozen install, build, test, pack dry run, `pnpm -r publish --access public --no-git-checks --provenance` |
| `publish-crates` | `cargo publish --dry-run` 후 `cargo publish` |
| `publish-mcp-registry` | GitHub OIDC(`id-token: write`); `server.json` 버전 일치 확인, npm `mcpName` 전파 대기, `mcp-publisher` 검증 후 Official MCP Registry 게시 |

| Secret | 사용 Job | 없을 때 |
| :--- | :--- | :--- |
| `CARGO_REGISTRY_TOKEN` | `publish-crates` | 게시를 건너뛰고 Job은 **성공** 처리 |

> `publish-npm`은 npm OIDC Trusted Publishing을 사용하므로 `NPM_TOKEN` 시크릿이 필요하지 않습니다. 각 npm 패키지에 `BlueHeartsWorkShop/vault-mem`과 `release.yml`(environment `npm`)을 trusted publisher로 등록하세요.

세 게시 Job은 서로 독립적이므로 레지스트리 게시가 실패해도 GitHub Release는 생성될 수 있습니다. 워크플로는 npm publish에 `--tag`를 넘기지 않으므로, prerelease 버전을 푸시하기 전에 어떤 dist-tag가 붙는지 확인하세요.

## 릴리스 후 확인

- [ ] 모든 Job 성공, publish 로그에 "skipping"이 없음
- [ ] GitHub Release에 압축 파일 3개가 있음
- [ ] `npm view @blueheartsworkshop/vault-mem version`이 새 버전을 표시
- [ ] crates.io의 `vault-mem-cli` 페이지가 새 버전을 표시
- [ ] 스모크 테스트: 설치 후 `vault-mem init --vault <임시-디렉터리> --config <임시-파일> --no-git`, `index`, `search`

게시 후 문제가 발견되면 태그를 옮기지 말고 새 patch 버전을 릴리스합니다.
