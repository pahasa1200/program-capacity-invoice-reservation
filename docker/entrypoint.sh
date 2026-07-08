#!/bin/sh
set -e

DB_HOST="${DB_HOST:-postgres}"
DB_PORT="${DB_PORT:-5432}"

echo "Waiting for Postgres at ${DB_HOST}:${DB_PORT}..."
until nc -z "$DB_HOST" "$DB_PORT"; do
  sleep 1
done
echo "Postgres is up."

# Run migrations first so the schema exists before seeding. (The app also has
# migrationsRun=true, which then becomes a no-op on boot.)
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "Running migrations..."
  npm run migration:run
fi

# Optionally seed demo data so the service is immediately usable.
if [ "${SEED_ON_BOOT:-true}" = "true" ]; then
  echo "Seeding demo data..."
  node -r ts-node/register scripts/seed.ts || echo "Seed skipped/failed (continuing)."
fi

echo "Starting service..."
exec node dist/main.js
