/**
 * Kiem tra trung TEN CONSTRAINT trong migration. SQL Server phan biet
 * constraint o pham vi database (schema), nen hai bang khac duoc dung
 * chung ten DEFAULT se sinh loi 2714.
 *
 * Dang chay: npx tsx scripts/check-constraint-names.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(
  new URL('../src/database/migrations/1700000000000-InitialSchema.ts', import.meta.url),
);
const src = readFileSync(file, 'utf8');

const blocks = src.split(/CREATE TABLE\s+/i).slice(1);
const seen = new Map<string, string>();

for (const block of blocks) {
  const table = block.match(/^(\w+)/)?.[1];
  if (!table) continue;

  for (const m of block.matchAll(/CONSTRAINT\s+(\w+)/gi)) {
    const name = m[1]!;
    const owner = seen.get(name);
    if (owner && owner !== table) {
      console.log(`[TRUNG] "${name}" — ${owner} va ${table}`);
    } else {
      seen.set(name, table);
    }
  }
}

// Index cung phai unique ten o pham vi database.
for (const m of src.matchAll(/CREATE\s+INDEX\s+(\w+)/gi)) {
  const name = m[1]!;
  const owner = seen.get(name);
  if (owner) {
    console.log(`[TRUNG] INDEX "${name}" — xung dot voi constraint cua ${owner}`);
  } else {
    seen.set(name, 'index');
  }
}

console.log(`\nTong ${seen.size} ten constraint/index da kiem tra.`);
