#!/usr/bin/env bash
# LAN preview server on a scratch copy of the prod DB (or seeded test data if there is none).
# Usage: scripts/preview.sh [--issue <id>] [--dry-run] [--mock espresso|mixed] [db]
# --mock builds a scratch DB from the made-up espresso export (scripts/mock-bq-export.ts) instead of a prod copy:
# espresso = an empty DB plus the full mock import; mixed = the seeded test data plus the full mock import.
# Port and DB follow the issue (from the branch worktree-<id>-*, or --issue; p12 = private #12),
# see scripts/ports.ts. Login password is `test`. The scratch dir (DATA_DIR) is deleted on exit.
set -euo pipefail
cd "$(dirname "$0")/.."
id="" dry=0 src="" mock=""
while [ $# -gt 0 ]; do
  case $1 in
    --issue) id=$2; shift ;;
    --dry-run) dry=1 ;;
    --mock) mock=$2; shift ;;
    *) src=$1; explicit=1 ;;
  esac
  shift
done
[ -n "$id" ] || id=$(git rev-parse --abbrev-ref HEAD | sed -nE 's/^worktree-(p?[0-9]+)-.*/\1/p')
case $mock in ''|espresso|mixed) ;; *) echo "bad --mock '$mock' (want espresso or mixed)" >&2; exit 2 ;; esac
if [ -n "$id" ] && ! [[ $id =~ ^p?[0-9]+$ ]]; then echo "bad --issue '$id' (want 142 or p12)" >&2; exit 2; fi
port=$(node scripts/ports.ts port "$id")
[ -n "$src" ] || src=$(node scripts/ports.ts db "$id")
# A fresh worktree has no per-issue copy yet: take the shared one, if there is one.
default=$(node scripts/ports.ts db)
if [ ! -f "$src" ] && [ -f "$default" ] && [ -z "${explicit:-}" ]; then
  [ $dry = 1 ] || { mkdir -p "$(dirname "$src")"; cp "$default" "$src"; }
  seen=$default
fi
ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost)"
if [ -n "$mock" ]; then kind="mock $mock data"
elif [ -f "$src" ] || [ -n "${seen:-}" ]; then kind="prod copy"; else kind="seeded test data"; fi
if [ $dry = 1 ]; then
  shown=${seen:-$src}; [ -z "$mock" ] || shown=.ui-test/preview-$port
  echo "Preview: http://$ip:$port  db: $shown ($kind)"
  exit 0
fi
mkdir -p .preview-data .ui-test
# The owner shared.db creates at boot (and the seed/mock scripts) comes from these. TOTP_KEY is a fixed preview-only key:
# the preview shared.db persists, so a random one could not decrypt it.
export SESSION_SECRET="$(openssl rand -hex 32)" OWNER_USERNAME=tester TOTP_KEY="$(printf %064d 0)"
ADMIN_PASSWORD_HASH="$(node scripts/hash-password.ts test)"
export ADMIN_PASSWORD_HASH
# DATA_DIR is a scratch dir: a prod copy goes in as bean-tracker.db, so every boot runs the one-time move to users/<owner>/account.db.
scratch=".preview-data/scratch-$(date +%s)"
trap 'kill "${pid:-}" 2>/dev/null || true; rm -rf "$scratch"' EXIT
trap 'exit 130' INT TERM
if [ -n "$mock" ]; then
  # Full mock import through the real import path; BQ weight curves stored like a Visualizer upload.
  scratch=".ui-test/preview-$port"
  rm -rf "$scratch"
  [ "$mock" = mixed ] && npx vite-node --config scripts/vite-node.config.mjs scripts/ui-seed.ts "$scratch"
  npx vite-node --config scripts/vite-node.config.mjs scripts/mock-bq-import.ts "$scratch"
  export CONFIG_PATH=tests/ui/fixtures/config.yaml
elif [ -f "$src" ]; then
  mkdir -p "$scratch"
  cp "$src" "$scratch/bean-tracker.db"
else
  # Same seed the UI tests use; ui-seed only writes under .ui-test/.
  scratch=".ui-test/preview-$port"
  npx vite-node --config scripts/vite-node.config.mjs scripts/ui-seed.ts "$scratch"
  export CONFIG_PATH=tests/ui/fixtures/config.yaml
fi
export DATA_DIR="$scratch"
echo "Preview: http://$ip:$port  sign in: tester / test  (data dir: $scratch, $kind)"
node_modules/.bin/vite dev --host --port "$port" --strictPort &
pid=$!
wait "$pid"
