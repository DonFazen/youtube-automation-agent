#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo "Install Node.js 24 with npm, then run this launcher again." >&2
  exit 1
fi
exec npm run studio -- "$@"
