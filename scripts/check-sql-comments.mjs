/**
 * Quet migration tim comment KHONG hop le nam trong SQL template literal.
 *
 * Migration viet T-SQL trong backtick template. Comment trong do phai la `--`.
 * Neu gap `//` o giua, TypeScript bao loi bien dich — va loi bien dich che mat
 * nguyen nhan that (template literal khong dong).
 *
 * Chay: node scripts/check-sql-comments.mjs
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION = join(
  process.cwd(),
  'src',
  'database',
  'migrations',
  '1700000000000-InitialSchema.ts',
);

const TICK = String.fromCharCode(96);
const lines = readFileSync(MIGRATION, 'utf8').split(/\r?\n/);

let inTemplate = false;
const problems = [];

lines.forEach((line, index) => {
  const ticks = line.split(TICK).length - 1;

  if (!inTemplate) {
    // Dong mo template: backtick le (so le). Neu chan, co the chua SQL inline.
    if (ticks % 2 === 1) inTemplate = true;
    return;
  }

  const isSqlComment = /^\s*--/.test(line);
  if (line.includes('//') && !isSqlComment) {
    problems.push({ line: index + 1, text: line.trim() });
  }

  if (ticks > 0) inTemplate = false;
});

if (problems.length === 0) {
  console.log('OK — moi comment trong SQL deu dung `--`.');
  process.exit(0);
}

console.log(`FO ${problems.length} comment khong hop le:`);
for (const p of problems) {
  console.log(`  dong ${p.line}: ${p.text}`);
}
process.exit(1);
