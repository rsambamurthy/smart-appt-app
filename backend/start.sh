#!/bin/sh
# ─────────────────────────────────────────────────────────────────────────────
# Startup: apply pending migrations (scripts/migrate-start.js). A failed migration stops the start; it is never
# recorded as applied without running.
# ─────────────────────────────────────────────────────────────────────────────

echo "=== DATABASE_URL check ==="
echo "DATABASE_URL prefix: $(echo "$DATABASE_URL" | cut -c1-30)..."

node scripts/migrate-start.js || exit 1

echo "=== Starting server ==="
exec node dist/index.js
