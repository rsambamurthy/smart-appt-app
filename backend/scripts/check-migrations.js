/**
 * CI: the migrations folder must build exactly the schema in schema.prisma: `prisma migrate diff` from the migrations
 * to the schema must hold no real difference (drift-rules.js says what isn't one). Anything else means a schema change
 * without its migration (or the reverse): add one with `prisma migrate dev`.
 */
const { execFileSync } = require('node:child_process');
const { realDifferences } = require('./drift-rules');

const shadow = process.argv[2];
if (!shadow) { console.error('usage: node scripts/check-migrations.js <shadow database url>'); process.exit(2); }
const out = execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'diff',
  '--from-migrations', 'prisma/migrations', '--to-schema-datamodel', 'prisma/schema.prisma', '--shadow-database-url', shadow, '--script'],
  { encoding: 'utf8' });
const unexpected = realDifferences(out);
if (unexpected.length) {
  console.error('The migrations and schema.prisma differ:\n\n' + unexpected.join(';\n\n') + ';');
  process.exit(1);
}
console.log('Migrations match schema.prisma.');
