#!/usr/bin/env sh
# One-line installer for vault-mem. Extra arguments are passed to `vault-mem install`.
set -eu

fail() {
  echo "vault-mem install: $1" >&2
  exit 1
}

command -v node >/dev/null 2>&1 || fail "Node.js 22.13.0 or later is required."
command -v npm >/dev/null 2>&1 || fail "npm is required."
node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' \
  || fail "Node.js 22.13.0 or later is required (found $(node -v))."

npm install -g @blueheartsworkshop/vault-mem
vault-mem install "$@"
