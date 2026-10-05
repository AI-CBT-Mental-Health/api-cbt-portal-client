/**
 * Quet migration tim comment KHONG hop le nam trong SQL template literal.
 *
 * Migration viet T-SQL trong backtick template truyen cho `queryRunner.query()`.
 * Comment trong do phai la `--` va KHONG duoc chua backtick:
 *   - `//` la comment cua TypeScript, khong phai cua SQL -> bi SQL bo qua.
 *   - backtick se DONG template literal som, lam `tsc` bao loi bien dich o
 *     mot cho hoan toan khac, che mat nguyen nhan that.
 *
 * Vì sao khong doi trang thai bang dem backtick: dong `` `); `` va dong
 * `` `CREATE INDEX ...`, `` deu co backtick nhung hoan toan hop le. Neu dem
 * backtick de suy ra trang thai, chi mot loi that o dong truoc cung lam moi
 * dong hop le phia sau bi quy chuc sai, tao bao dong nhau. Thay vao do, noi
 * dung SQL duoc cat bang regex theo cap do long nhau tu `queryRunner.query(`
 * den dong ket thuc `);` — dung cap do, khong phai dem backtick.
 *
 * Chay: npm run check:sql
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

/**
 * Tim khoi SQL: tu dong co `queryRunner.query(` den dong ket thuc `);`.
 *
 * Nhiều lệnh SQL có thể dùng chung một `queryRunner.query()`:
 *   await queryRunner.query(`
 *     CREATE TABLE a (...);
 *     CREATE TABLE b (...);
 *   `);
 * nen phai dem dau ngoac thay vi dung ngay dong `query(`. Dung den khi cap do
 * ngoac quay lai 0.
 */
function findSqlBlocks() {
  /** @type {{ start: number; end: number }[]} */
  const blocks = [];

  for (const [index, line] of lines.entries()) {
    if (!/queryRunner\.query\(/.test(line)) continue;

    let depth = (line.match(/\(/g) ?? []).length - (line.match(/\)/g) ?? []).length;
    let end = index;

    for (let i = index + 1; i < lines.length && depth > 0; i++) {
      depth += (lines[i].match(/\(/g) ?? []).length;
      depth -= (lines[i].match(/\)/g) ?? []).length;
      end = i;
    }

    blocks.push({ start: index, end });
  }

  return blocks;
}

const problems = [];
const blocks = findSqlBlocks();

if (blocks.length === 0) {
  console.error(
    'LOI: khong tim thay khoi `queryRunner.query(` nao. Regex doi bang truoc khi tin ket qua.',
  );
  process.exit(2);
}

for (const { start, end } of blocks) {
  for (let i = start; i <= end; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Comment SQL hop le: khong duoc chua backtick lam template dong som.
    if (trimmed.startsWith('--')) {
      if (line.includes(TICK)) {
        problems.push({
          line: i + 1,
          reason: 'backtick trong comment SQL lam dong template literal som',
          text: trimmed,
        });
      }
      continue;
    }

    // Comment TypeScript lai nam trong khoi SQL -> T-SQL se khong bo qua.
    if (line.includes('//')) {
      problems.push({
        line: i + 1,
        reason: 'comment `//` trong SQL — T-SQL chi hieu `--`',
        text: trimmed,
      });
    }
  }
}

if (problems.length === 0) {
  console.log('OK — moi comment trong SQL deu dung `--` va khong chua backtick.');
  process.exit(0);
}

console.log(`FO ${problems.length} van de trong SQL:`);
for (const p of problems) {
  console.log(`  dong ${p.line}: ${p.reason}`);
  console.log(`    ${p.text}`);
}
process.exit(1);
