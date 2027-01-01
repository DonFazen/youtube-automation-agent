#!/usr/bin/env bash
# Build the pinned OpenSSF CLI with only the issue transport replaced.
# The Go module cache and upstream source on disk stay unchanged.
set -euo pipefail
export GOWORK=off
source_dir="$(cd "$(dirname "$0")" && pwd)"
output="${1:?Pass an absolute output binary path}"
[[ "$output" == /* ]] || { echo 'Use an absolute output path' >&2; exit 1; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
go mod download -json github.com/ossf/criticality_score/v2@v2.0.4 > "$work/module.json"
root="$(node - "$work" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [work] = process.argv.slice(2);
const mod = JSON.parse(fs.readFileSync(path.join(work, 'module.json'), 'utf8'));
if (mod.Version !== 'v2.0.4' || mod.Sum !== 'h1:RiNO0CLKGde18Srus5OWGVahI1qg7YfPz67j/whwkdU=') {
  throw Error('Unexpected upstream module. Review the pagination fix before upgrading.');
}
process.stdout.write(mod.Dir);
NODE
)"
cp -R "$root" "$work/source"
chmod -R u+w "$work/source"
cd "$work/source"
cp "$source_dir/issues.go" "$source_dir/issues_test.go" internal/collector/github/legacy/
go test -mod=readonly -count=1 -v ./internal/collector/github/legacy
go build -mod=readonly -o "$output" ./cmd/criticality_score
