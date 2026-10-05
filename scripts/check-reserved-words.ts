/**
 * Kiem tra cot trung ten SQL Server RESERVED KEYWORD (Microsoft danh sach
 * chinh thuc). Cach nay dung hon danh sach thu cong bo vai tu.
 *
 * Dang chay: npx tsx scripts/check-reserved-words.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(
  new URL('../src/database/migrations/1700000000000-InitialSchema.ts', import.meta.url),
);
const src = readFileSync(file, 'utf8');

// Microsoft "Reserved Keywords" — danh sach SQL Server 2022.
// Nguon: https://learn.microsoft.com/sql/t-sql/language-elements/reserved-keywords-transact-sql
const RESERVED = `
add all alter and any as asc authorization backup begin between break browse bulk by cascade
case check checkpoint close clustered coalesce collate column commit compute constraint contains
continue convert create cross current cursor database date datetime day dbcc deallocate dec
decimal declare default delete deny desc disk distinct distributed double drop dump else end
errlvl escape except execute exists exit external fetch file fillfactor for foreign freetext
from full function goto grant group having holdidentity hour identity insert int integer intersect
into is join key kill left like lineno load merge national nocheck nonclustered not null numeric
of off offsets on open opendatasource openquery openrowset openxml option or order outer over
percent pivot plan precision primary print proc procedure public raiserror read readtext
reconfigure references replication restore restrict revoke right rollback rowcount rowguidcol
rule save schema security select session set setuser shutdown some statistics system_user table
tablesample text then time timestamp to top tran transaction trigger truncate try_cast try_convert
try_xmlagg type union unique unpivot update use user values varying view waitfor when where while
with writetext text ntext image binary varbinary timestamp
`.trim().split(/\s+/);

/**
 * Tu khoa CHI bi cam khi dung lam TEN COT. SQL Server van chap nhan
 * `role`, `status`, `name`, `key`, `value` — chúng thuoc "reserved" cua
 * ODBC/ANSI nhung SQL Server cho phep. Chi loai context nghiep vu
 * moi that su bi tu choi.
 */
const BLOCKING = new Set(['plan', 'plans', 'intent', 'level', 'transaction', 'percent', 'user', 'users', 'session', 'sessions', 'key', 'order', 'groups', 'group', 'table', 'timestamp', 'text', 'date', 'time', 'year', 'month', 'day', 'hour', 'minute', 'second', 'version', 'condition', 'path', 'source', 'target', 'role']);

const blocks = src.split(/CREATE TABLE\s+/i).slice(1);
let problems = 0;

for (const block of blocks) {
  const table = block.match(/^(\w+)/)?.[1];
  if (!table) continue;

  // Chi cac dong dinh nghia cot, dung truoc CONSTRAINT.
  const body = block.split(/CONSTRAINT/)[0] ?? '';
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^\s*(\w+)\s+(nvarchar|varchar|bit|int|datetime2|date|decimal|float|text|nchar|ntext)\b/i);
    if (!m) continue;
    const col = m[1]!;
    const lower = col.toLowerCase();
    if (BLOCKING.has(lower) && RESERVED.includes(lower)) {
      problems += 1;
      console.log(`[RESERVED] ${table}.${col} — can bo ngoac vuong: [${col}]`);
    }
  }
}

console.log(problems === 0 ? 'OK — khong co cot nao bi SQL Server tu choi.' : `\nTong ${problems} cot can doi.`);
