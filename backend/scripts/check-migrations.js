/**
 * CI: the migrations folder must build exactly the schema in schema.prisma. `prisma migrate diff` from the migrations
 * to the schema must be empty, except for the objects schema.prisma cannot express (partial unique indexes and CHECK
 * constraints, written by hand in a migration): Prisma proposes dropping those, and they are allowed here by name.
 * Also allowed: re-setting an empty-array default that the migrations already set (`SET DEFAULT ARRAY[]::VARCHAR(40)[]`).
 * Postgres stores such a default as `(ARRAY[]::varchar[])::varchar(40)[]`, which Prisma never reads back as equal to
 * its own, so it proposes the same default on every run.
 * Anything else means a schema change without its migration (or the reverse): add one with `prisma migrate dev`.
 */
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');

const shadow = process.argv[2];
if (!shadow) { console.error('usage: node scripts/check-migrations.js <shadow database url>'); process.exit(2); }
const dir = join(__dirname, '..', 'prisma', 'migrations');
const handWritten = new Set();
for (const m of readdirSync(dir)) {
  if (!/^\d/.test(m)) continue;
  const sql = readFileSync(join(dir, m, 'migration.sql'), 'utf8');
  for (const x of sql.matchAll(/CREATE UNIQUE INDEX "([^"]+)"[\s\S]*?WHERE[^;]*;/g)) handWritten.add(x[1]);
  for (const x of sql.matchAll(/ADD CONSTRAINT "([^"]+)"\s+CHECK/g)) handWritten.add(x[1]);
}
const out = execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'diff',
  '--from-migrations', 'prisma/migrations', '--to-schema-datamodel', 'prisma/schema.prisma', '--shadow-database-url', shadow, '--script'],
  { encoding: 'utf8' });
const statements = out.split(';').map((s) => s.replace(/--.*$/gm, '').trim()).filter(Boolean);
const allSql = readdirSync(dir).filter((m) => /^\d/.test(m)).map((m) => readFileSync(join(dir, m, 'migration.sql'), 'utf8')).join('\n');
const sameEmptyArrayDefault = (s) => {
  const m = /^ALTER TABLE "[^"]+" ALTER COLUMN "([^"]+)" SET DEFAULT (ARRAY\[\]::[A-Z]+(?:\(\d+\))?\[\])$/.exec(s.replace(/\s+/g, ' '));
  return !!m && allSql.includes(`"${m[1]}"`) && allSql.includes(`DEFAULT ${m[2]}`);
};
const unexpected = statements.filter((s) => {
  if (sameEmptyArrayDefault(s)) return false;
  const name = /DROP (?:INDEX|CONSTRAINT) "?([^"\s]+)"?/i.exec(s)?.[1];
  return !(name && handWritten.has(name));
});
if (unexpected.length) {
  console.error('The migrations and schema.prisma differ:\n\n' + unexpected.join(';\n\n') + ';');
  process.exit(1);
}
console.log(`Migrations match schema.prisma (${handWritten.size} hand-written indexes / checks allowed).`);
