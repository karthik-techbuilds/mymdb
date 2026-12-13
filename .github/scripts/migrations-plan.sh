#!/usr/bin/env bash
# Lists the migrations `supabase db push` would apply, and refuses to go on if the
# database has no migration history (then every file, from 0001, would look new).
set -euo pipefail

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "::error::Add the SUPABASE_DB_URL secret (Settings -> Secrets and variables -> Actions)."
  exit 1
fi

supabase db push --db-url "$SUPABASE_DB_URL" --dry-run 2>&1 | tee plan.txt  # the list goes to stderr

if grep -q "0001_init.sql" plan.txt; then
  echo "::error::The database has no migration history, so every migration looks new. Record the applied ones first (README, 'Database migrations')."
  exit 1
fi
