#!/usr/bin/env bash
# Recreate the local test database (plain Postgres + Supabase stub) and apply all migrations.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-fin_test}
export PGPASSWORD=${PGPASSWORD:-tester}
P="psql -h ${PGHOST:-localhost} -U ${PGUSER:-tester} -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists $DB" -c "create database $DB" 2>/dev/null
for f in tests/sql/supabase_stub.sql supabase/migrations/*.sql; do $P -d "$DB" -f "$f"; done
echo "migrations applied to $DB"
