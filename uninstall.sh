#!/usr/bin/env sh
# One-line uninstaller for vault-mem. Extra arguments are passed to `vault-mem uninstall`.
set -eu

if command -v vault-mem >/dev/null 2>&1; then
  vault-mem uninstall "$@"
  # Keep the package installed when the caller only asked for a preview.
  for arg in "$@"; do
    if [ "$arg" = "--dry-run" ]; then exit 0; fi
  done
  if command -v npm >/dev/null 2>&1; then
    npm uninstall -g @blueheartsworkshop/vault-mem
  fi
else
  npx -y @blueheartsworkshop/vault-mem uninstall "$@"
fi
