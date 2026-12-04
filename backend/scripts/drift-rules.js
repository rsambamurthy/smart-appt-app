/**
 * What a `prisma migrate diff` script may contain without meaning a real difference — shared by the CI check
 * (check-migrations.js) and the start-up drift report (migrate-start.js), so the two never disagree.
 * - dropping a partial unique index or CHECK constraint written by hand in a migration (schema.prisma can't express them);
 * - re-setting an empty-array default the migrations already set: Postgres stores `ARRAY[]::VARCHAR(40)[]` as
 *   `(ARRAY[]::varchar[])::varchar(40)[]`, which Prisma never reads back as equal, so it proposes it on every run.
 */
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const dir = join(__dirname, '..', 'prisma', 'migrations');

function migrationsSql() {
  return readdirSync(dir).filter((m) => /^\d/.test(m)).map((m) => readFileSync(join(dir, m, 'migration.sql'), 'utf8')).join('\n');
}

function handWritten(sql) {
  const names = new Set();
  for (const x of sql.matchAll(/CREATE UNIQUE INDEX "([^"]+)"[\s\S]*?WHERE[^;]*;/g)) names.add(x[1]);
  for (const x of sql.matchAll(/ADD CONSTRAINT "([^"]+)"\s+CHECK/g)) names.add(x[1]);
  return names;
}

/** The statements of a diff script that are real differences. */
function realDifferences(script) {
  const sql = migrationsSql();
  const allowed = handWritten(sql);
  const statements = script.split(';').map((s) => s.replace(/--.*$/gm, '').trim()).filter(Boolean);
  return statements.filter((s) => {
    const flat = s.replace(/\s+/g, ' ');
    const arr = /^ALTER TABLE "[^"]+" ALTER COLUMN "([^"]+)" SET DEFAULT (ARRAY\[\]::[A-Z]+(?:\(\d+\))?\[\])$/.exec(flat);
    if (arr && sql.includes(`"${arr[1]}"`) && sql.includes(`DEFAULT ${arr[2]}`)) return false;
    const name = /DROP (?:INDEX|CONSTRAINT) "?([^"\s]+)"?/i.exec(flat)?.[1];
    return !(name && allowed.has(name));
  });
}

module.exports = { realDifferences, handWritten, migrationsSql };
