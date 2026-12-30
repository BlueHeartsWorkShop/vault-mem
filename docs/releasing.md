# Releasing

[한국어](./releasing.ko.md)

See also: [Architecture](./architecture.md) · [CONTRIBUTING.md](../CONTRIBUTING.md)

## Versioning

The project follows [SemVer](https://semver.org/). All packages share one version, and the Git tag is `v<version>` (for example `v1.2.3`).

### Version sync checklist

No script or CI step checks these, so update all of them:

| Location | Field |
| :--- | :--- |
| `package.json` | `version` |
| `packages/core/package.json` | `version` |
| `packages/cli/package.json` | `version` |
| `packages/monitor/package.json` | `version` |
| `crates/vault-mem-cli/Cargo.toml` | `version` |
| `crates/vault-mem-cli/Cargo.lock` | `vault-mem-cli` entry (updated by `cargo build`) |
| `packages/cli/src/mcp-server.ts` | MCP server `version` |
| `packages/monitor/src/mcp-server.ts` | MCP server `version` |
| `packages/monitor/src/ui/app.ts` | MCP App `version` |
| `packages/monitor/scripts/build.mjs` | both plugin manifest `version` values |
| `server.json` | `version`, `packages[0].version` |

Find leftovers:

```bash
git grep -nF "<old-version>" -- ':!pnpm-lock.yaml' ':!crates/vault-mem-cli/Cargo.lock'
```

Internal dependencies use `workspace:*`, which pnpm replaces at publish time.

## Pre-release checklist

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
cargo test --manifest-path crates/vault-mem-cli/Cargo.toml
pnpm -r exec pnpm pack --dry-run
cargo publish --dry-run --manifest-path crates/vault-mem-cli/Cargo.toml
```

Also:

- [ ] Versions synced (table above)
- [ ] `CHANGELOG.md` and `CHANGELOG.ko.md` updated for this version
- [ ] Docs match behavior, in both languages
- [ ] Tarball file lists contain only intended files; no secrets or personal paths
- [ ] CI is green on `main`

The release workflow runs neither `typecheck` nor `cargo test`, so do not skip the local checks. `cargo publish --dry-run` expects a clean working tree; commit first.

## Tag and push

```bash
git switch main && git pull --ff-only
git tag -a v1.2.3 -m "vault-mem v1.2.3"
git push origin v1.2.3
```

Pushing a `v*` tag starts the release immediately. Published npm and crates.io versions cannot be overwritten.

## `release.yml` pipeline

```
push tag v*
   └─ build-rust (3 targets)
        ├─ github-release
        ├─ publish-npm
        │    └─ publish-mcp-registry
        └─ publish-crates
```

| Job | Steps |
| :--- | :--- |
| `build-rust` | Release build on Linux, macOS, and Windows; packages `.tar.gz` / `.zip` |
| `github-release` | Attaches the three archives; marks a prerelease if the tag contains `-` |
| `publish-npm` | Environment `npm`; Node 24, pnpm 10, OIDC Trusted Publishing; frozen install, build, test, pack dry run, `pnpm -r publish --access public --no-git-checks --provenance` |
| `publish-crates` | `cargo publish --dry-run`, then `cargo publish` |
| `publish-mcp-registry` | GitHub OIDC (`id-token: write`); checks `server.json` matches the tag, waits for npm `mcpName` propagation, validates with `mcp-publisher`, and publishes to the Official MCP Registry |

| Secret | Used by | If missing |
| :--- | :--- | :--- |
| `CARGO_REGISTRY_TOKEN` | `publish-crates` | Publish is skipped and the job **succeeds** |

> `publish-npm` uses npm OIDC Trusted Publishing (no `NPM_TOKEN` secret required). Register `BlueHeartsWorkShop/vault-mem` and `release.yml` (environment `npm`) as a trusted publisher on each npm package.

The three publishing jobs are independent: a GitHub Release can exist even if a registry publish failed. The workflow passes no `--tag` to npm publish, so check how a prerelease version would be tagged before pushing one.

## After the release

- [ ] All jobs passed, and publish logs do not say "skipping"
- [ ] GitHub Release has all three archives
- [ ] `npm view @blueheartsworkshop/vault-mem version` shows the new version
- [ ] The crates.io page for `vault-mem-cli` shows the new version
- [ ] Smoke test: install, `vault-mem init --vault <temp-dir> --config <temp-file> --no-git`, `index`, `search`

If something is wrong after publishing, release a new patch version instead of moving the tag.
