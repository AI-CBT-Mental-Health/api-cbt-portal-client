/**
 * Kiem tra FK cascade: SQL Server chi cho phep MOT duong CASCADE toi mot
 * bang. Bang nao co >= 2 FK tro toi cung `users(id)` deu bi loi 1785.
 *
 * Dung: npx tsx scripts/check-cascade-paths.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(
  new URL('../src/database/migrations/1700000000000-InitialSchema.ts', import.meta.url),
);
const src = readFileSync(file, 'utf8');

// Tach tung khoi CREATE TABLE ... (...)
const blocks = src.split(/CREATE TABLE\s+/i).slice(1);
let problems = 0;

for (const block of blocks) {
  const table = block.match(/^(\w+)/)?.[1];
  if (!table) continue;

  const fks = [...block.matchAll(
    /CONSTRAINT\s+(\w+)\s+FOREIGN KEY\s*\(\s*([^)]+?)\s*\)\s*REFERENCES\s+(\w+)\s*\(\s*(\w+)\s*\)\s*ON DELETE\s+(\w+)/gi,
  )].map((m) => ({ name: m[1]!, col: m[2]!.trim(), ref: m[3]!, action: m[5]!.toUpperCase() }));

  // Gom theo bang dich.
  const byRef = new Map<string, typeof fks>();
  for (const fk of fks) {
    byRef.set(fk.ref, [...(byRef.get(fk.ref) ?? []), fk]);
  }

  for (const [ref, list] of byRef) {
    // CASCADE va SET NULL deu la "duong cascade" — SQL Server 1785 chan ca
    // hai. NO ACTION va SET DEFAULT moi duoc phep tren duong cycle.
    const cascading = list.filter(
      (fk) => fk.action === 'CASCADE' || fk.action === 'SET NULL',
    );
    if (cascading.length <= 1) continue;
    problems += 1;
    console.log(`\n[LOI] ${table} -> ${ref}: ${cascading.length} duong cascade`);
    for (const fk of cascading) {
      console.log(`   ${fk.action.padEnd(9)} ${fk.name} (${fk.col})`);
    }
    // De xuat: giu 1 CASCADE (uu tien cot "so huu"), doi con lai sang NO ACTION.
    const owner =
      cascading.find((fk) => /^(user_id|client_id|supervisor_id)$/.test(fk.col)) ?? cascading[0]!;
    for (const fk of cascading) {
      if (fk === owner) continue;
      console.log(`   -> doi ${fk.name} sang NO ACTION`);
    }
  }
}

console.log(problems === 0 ? '\nOK — khong co bang nao nhieu duong cascade.' : `\nTong ${problems} bang bi loi.`);
