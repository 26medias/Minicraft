#!/usr/bin/env bash
# Builds the pre-siege server (commit $BASE) so a test can open a post-C database with it.
# Usage: compat-check.sh <outdir>   prints <outdir>/mcserver-old. It never runs the binary and never touches a live one.
set -euo pipefail
BASE="${COMPAT_BASE:-ff27317}"
OUT="${1:?usage: compat-check.sh <outdir>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
GO="${GO:-$HOME/.local/go/bin/go}"
command -v git >/dev/null 2>&1 || { echo "compat-check: git is missing" >&2; exit 1; }
[ -x "$GO" ] || GO="$(command -v go || true)"
[ -n "$GO" ] || { echo "compat-check: go is missing" >&2; exit 1; }
git -C "$ROOT" cat-file -e "$BASE^{commit}" || { echo "compat-check: commit $BASE is not in this repository" >&2; exit 1; }
mkdir -p "$OUT/base"
git -C "$ROOT" archive "$BASE" server | tar -x -C "$OUT/base"
( cd "$OUT/base/server" && "$GO" build -o "$OUT/mcserver-old" ./cmd/mcserver )
echo "$OUT/mcserver-old"
