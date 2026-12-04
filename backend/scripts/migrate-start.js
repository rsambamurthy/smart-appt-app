/**
 * Migrations at start-up (start.sh). Replaces the old self-healing step, which marked every migration as applied
 * when `migrate deploy` failed — so a broken migration could be recorded as run without ever running.
 *
 * 1. A database made before the baseline (it already has the tables, and no baseline in its history) records the
 *    baseline as applied, once, without running it.
 * 2. `prisma migrate deploy` runs whatever is new. If it fails, this exits non-zero and the deploy stops: the old
 *    release keeps serving, and the error is in the log.
 * 3. Drift between the database and schema.prisma is logged (not fatal), so a difference left by the old history is
 *    visible instead of silent.
 */
const { execFileSync, spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');

const BASELINE = '20261204000000_baseline';
const prismaBin = require.resolve('prisma/build/index.js');
const prisma = (...args) => spawnSync(process.execPath, [prismaBin, ...args], { stdio: 'inherit' });

async function main() {
  const db = new PrismaClient();
  try {
    const [{ existing }] = await db.$queryRawUnsafe(`select to_regclass('public.associations') is not null as existing`);
    const [{ history }] = await db.$queryRawUnsafe(`select to_regclass('public._prisma_migrations') is not null as history`);
    let recorded = false;
    if (history) {
      const rows = await db.$queryRawUnsafe(`select 1 from _prisma_migrations where migration_name = $1 and finished_at is not null`, BASELINE);
      recorded = rows.length > 0;
    }
    if (existing && !recorded) {
      console.log(`=== Existing database: recording ${BASELINE} as applied (its tables are already here) ===`);
      execFileSync(process.execPath, [prismaBin, 'migrate', 'resolve', '--applied', BASELINE], { stdio: 'inherit' });
    }
  } finally {
    await db.$disconnect();
  }

  console.log('=== Running database migrations ===');
  const deploy = prisma('migrate', 'deploy');
  if (deploy.status !== 0) {
    console.error('!!! migrate deploy failed: not starting. Fix the migration; nothing has been marked as applied.');
    process.exit(1);
  }

  if (process.env.SKIP_DRIFT_CHECK !== '1') {
    const drift = prisma('migrate', 'diff', '--from-url', process.env.DATABASE_URL, '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code');
    if (drift.status === 2) console.warn('!!! The database differs from schema.prisma (see above). Not fatal; add a migration to close the gap.');
    else if (drift.status === 0) console.log('=== Database matches schema.prisma ===');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
