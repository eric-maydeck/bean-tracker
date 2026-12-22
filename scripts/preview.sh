#!/usr/bin/env bash
# LAN preview server on a scratch copy of the prod data (or seeded test data if there is none).
# A prod copy is a folder (shared.db + users/1/account.db) or an old single-file .db (moved at boot).
# Usage: scripts/preview.sh [--issue <id>] [--dry-run] [--mock espresso|mixed] [--mfa] [--private] [db]
# tester signs in without an authenticator code (PREVIEW_SKIP_MFA, dev server only); --mfa keeps the code, for sign-in/auth reviews.
# tester's pages are Public, so a review opens them signed out (user, 2026-12-22); --private makes them Private, for visibility reviews.
# --mock builds a scratch DB from the made-up espresso export (scripts/mock-bq-export.ts) instead of a prod copy:
# espresso = an empty DB plus the full mock import; mixed = the seeded test data plus the full mock import.
# Port and DB follow the issue (from the branch worktree-<id>-*, or --issue; p12 = private #12),
# see scripts/ports.ts. Login password is `test`. The scratch dir (DATA_DIR) is deleted on exit.
set -euo pipefail
cd "$(dirname "$0")/.."
id="" dry=0 src="" mock="" mfa=0 private=0
while [ $# -gt 0 ]; do
  case $1 in
    --issue) id=$2; shift ;;
    --dry-run) dry=1 ;;
    --mock) mock=$2; shift ;;
    --mfa) mfa=1 ;;
    --private) private=1 ;;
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
if [ ! -e "$src" ] && [ -e "$default" ] && [ -z "${explicit:-}" ]; then
  [ $dry = 1 ] || { mkdir -p "$(dirname "$src")"; cp -R "$default" "$src"; }
  seen=$default
fi
ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost)"
if [ -n "$mock" ]; then kind="mock $mock data"
elif [ -e "$src" ] || [ -n "${seen:-}" ]; then kind="prod copy"; else kind="seeded test data"; fi
if [ $dry = 1 ]; then
  shown=${seen:-$src}; [ -z "$mock" ] || shown=.ui-test/preview-$port
  echo "Preview: http://$ip:$port  db: $shown ($kind)"
  exit 0
fi
mkdir -p .preview-data .ui-test
# The owner shared.db creates at boot (and the seed/mock scripts) comes from these. TOTP_KEY is a fixed preview-only key:
# the kept accounts below persist, so a random one could not decrypt them.
export SESSION_SECRET="$(openssl rand -hex 32)" OWNER_USERNAME=tester TOTP_KEY="$(printf %064d 0)"
[ $mfa = 1 ] || export PREVIEW_SKIP_MFA=tester
ADMIN_PASSWORD_HASH="$(node scripts/hash-password.ts test)"
export ADMIN_PASSWORD_HASH
# shared.db lives in the scratch data dir, which is wiped. Kept between runs (the first sign-in sets up an authenticator once):
# the account tables, in a file outside the scratch dir. Prod copies and seeded/mock data keep separate files.
keep=.preview-data/shared.db; { [ -n "$mock" ] || [ ! -e "$src" ]; } && keep=.ui-test/preview-shared.db
ACCOUNT_TABLES="accounts recovery_codes sessions trusted_devices"
# Put the kept account rows into $scratch/shared.db (copy it whole when the data dir has none yet; the boot move adds the rest).
CLEAR_ACCOUNTS="DELETE FROM recovery_codes; DELETE FROM sessions; DELETE FROM trusted_devices; DELETE FROM accounts;"
restore_accounts() {
  if [ ! -f "$keep" ]; then
    # A prod-copy folder brings the real accounts: empty them, so the boot creates tester as the owner (id 1, as users/1).
    [ "${prod_folder:-}" != 1 ] || sqlite3 -bail "$scratch/shared.db" "BEGIN; $CLEAR_ACCOUNTS COMMIT;"
    return 0
  fi
  if [ ! -f "$scratch/shared.db" ]; then mkdir -p "$scratch"; cp "$keep" "$scratch/shared.db"; return 0; fi
  # One transaction, so a failure changes nothing. The CLI runs with foreign keys off (no cascade): children are emptied
  # first and refilled last. Ids match because the owner is always the first account. Only the columns both files have
  # are copied: the copy and the kept file can be from different schema versions (the boot adds the missing ones).
  local sql="ATTACH '$keep' AS k; BEGIN; $CLEAR_ACCOUNTS" cols
  for t in $ACCOUNT_TABLES; do
    cols=$(sqlite3 "$scratch/shared.db" "ATTACH '$keep' AS k; SELECT group_concat(name) FROM pragma_table_info('$t') WHERE name IN (SELECT name FROM pragma_table_info('$t', 'k'));")
    sql="$sql INSERT INTO $t ($cols) SELECT $cols FROM k.$t;"
  done
  sqlite3 -bail "$scratch/shared.db" "$sql COMMIT;"
}
# Only after the seed/mock setup and restore_accounts both succeeded ($restored): an aborted or failed start must not
# overwrite the kept file with a fresh, authenticator-less owner. Written beside it and moved over, so it is never deleted first.
restored=0
save_accounts() {
  [ "$restored" = 1 ] && [ -f "$scratch/shared.db" ] || return 0
  rm -f "$keep.tmp"
  sqlite3 "$scratch/shared.db" ".backup '$keep.tmp'" && mv "$keep.tmp" "$keep"
}
# DATA_DIR is a scratch dir: a prod-copy folder goes in as is; an old single-file copy goes in as bean-tracker.db, so the
# boot runs the one-time move to users/<owner>/account.db.
# The EXIT trap covers every mode (prod copy, seeded, mock): stop the server, keep the accounts, delete the scratch dir.
scratch=".preview-data/scratch-$(date +%s)"
trap 'kill "${pid:-}" 2>/dev/null || true; save_accounts || true; rm -rf "$scratch"' EXIT
trap 'exit 130' INT TERM
if [ -n "$mock" ]; then
  # Full mock import through the real import path; BQ weight curves stored like a Visualizer upload.
  scratch=".ui-test/preview-$port"
  rm -rf "$scratch"
  [ "$mock" = mixed ] && npx vite-node --config scripts/vite-node.config.mjs scripts/ui-seed.ts "$scratch"
  npx vite-node --config scripts/vite-node.config.mjs scripts/mock-bq-import.ts "$scratch"
  export CONFIG_PATH=tests/ui/fixtures/config.yaml
elif [ -d "$src" ]; then
  mkdir -p "$scratch"
  cp -R "$src/." "$scratch/"
  prod_folder=1
elif [ -f "$src" ]; then
  mkdir -p "$scratch"
  cp "$src" "$scratch/bean-tracker.db"
else
  # Same seed the UI tests use; ui-seed only writes under .ui-test/.
  scratch=".ui-test/preview-$port"
  npx vite-node --config scripts/vite-node.config.mjs scripts/ui-seed.ts "$scratch"
  export CONFIG_PATH=tests/ui/fixtures/config.yaml
fi
restore_accounts
restored=1
# Owner visibility, set every run (the kept file carries the last run's): Public, or Private with --private. Set on the row
# a copy or the kept file brought; the marker decides what the boot's publishOwnerOnce does (cleared: it makes the owner
# Public, also when the boot creates it or adds the column to an old copy; set: it leaves it alone).
if [ -f "$scratch/shared.db" ]; then
  vis=public marker="DELETE FROM site_settings WHERE key = 'owner_public_set';"
  [ $private = 0 ] || vis=private marker="INSERT OR REPLACE INTO site_settings (key, value) VALUES ('owner_public_set', '1');"
  has() { [ "$(sqlite3 "$scratch/shared.db" "SELECT count(*) FROM pragma_table_info('$1') WHERE name = '$2'")" = 1 ]; }
  sql=""
  ! has accounts visibility || sql="UPDATE accounts SET visibility = '$vis' WHERE role = 'owner';"
  ! has site_settings key || sql="$sql $marker"
  [ -z "$sql" ] || sqlite3 -bail "$scratch/shared.db" "$sql"
fi
export DATA_DIR="$scratch"
echo "Preview: http://$ip:$port  sign in: tester / test  (data dir: $scratch, $kind)"
node_modules/.bin/vite dev --host --port "$port" --strictPort &
pid=$!
wait "$pid"
