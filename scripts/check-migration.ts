/**
 * Kiem tra 3 loi cua MSSQL ma review mat thoi gian bo qua:
 *   1. 1785 — nhieu duong CASCADE/SET NULL toi cung mot bang.
 *   2. 2714 — trung TEN constraint (constraint o pham vi database, khong
 *      pham vi bang).
 *   3. 156  — cot trung ten RESERVED KEYWORD cua T-SQL.
 *
 * Chay TRUOC `npm run migration:run` (nhanh hon viec lap lai va reset DB).
 * Dung: npx tsx scripts/check-migration.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(
  new URL('../src/database/migrations/1700000000000-InitialSchema.ts', import.meta.url),
);
const src = readFileSync(FILE, 'utf8');

/**
 * Microsoft: Reserved Keywords (Transact-SQL).
 * Chay SQL Server se bao 156 khi dung lam TEN COT/TRANG.
 * Nguon: learn.microsoft.com/sql/t-sql/language-elements/reserved-keywords-transact-sql
 */
const TSQL_RESERVED = new Set(
  `add all alter and any as asc authorization backup begin between break browse bulk by cascade
   case catch check checkpoint close clustered coalesce collate column commit compute constraint
   contains continue convert count create cross current cursor database date datetime day dbcc
   deallocate dec decimal declare default delete deny desc disk distinct distributed double drop
   dump else end errlvl escape except execute exists exit external fetch file fillfactor for
   foreign freetext from full function goto grant group having hold host hour identity in index
   inner insert intersect into is join key kill left like lineno load merge more move national
   nocheck nonclustered not null numeric of off offsets on open opendatasource openquery
   openrowset openxml option or order outer out over percent pivot plan precision primary print
   proc procedure public raiserror read readtext reconfigure references replication restore
   restrict return revert revoke right rollback rowcount rowguidcol rule save schema security
   select session set setuser shutdown some statistics system_user table tablesample text then
   time timestamp to top tran transaction trigger truncate try_cast try_convert try_xmlagg type
   union unique unpivot update use user values varying view waitfor when where while with
   writetext`
    .trim()
    .split(/\s+/),
);

/**
 * Tu nam trong danh sach reserved nhung MSSQL 2022 van CHAP NHAN lam ten cot.
 * Xac nhan bang migration that chay khong loi. Chi giu lai khi that chay that.
 */
const ACCEPTED_AS_COLUMN = new Set(['type']);

interface Fk {
  name: string;
  col: string;
  ref: string;
  action: string;
}

const blocks = src.split(/CREATE TABLE\s+/i).slice(1);
const problems: string[] = [];

/** Ten constraint/index o pham vi database — phai unique toan cuc. */
const constraintOwner = new Map<string, string>();

for (const block of blocks) {
  const table = block.match(/^(\w+)/)?.[1];
  if (!table) continue;

  // ─── 1. Duong cascade ───────────────────────────────────────────────
  const fks: Fk[] = [...block.matchAll(
    /CONSTRAINT\s+(\w+)\s+FOREIGN KEY\s*\(\s*([^)]+?)\s*\)\s*REFERENCES\s+(\w+)\s*\(\s*(\w+)\s*\)\s*ON DELETE\s+(\w+)/gi,
  )].map((m) => ({ name: m[1]!, col: m[2]!.trim(), ref: m[3]!, action: m[5]!.toUpperCase() }));

  const byRef = new Map<string, Fk[]>();
  for (const fk of fks) byRef.set(fk.ref, [...(byRef.get(fk.ref) ?? []), fk]);

  for (const [ref, list] of byRef) {
    // CASCADE va SET NULL deu la duong lan truyền. NO ACTION / SET DEFAULT
    // moi duoc phep tren duong cycle.
    const cascade = list.filter((fk) => fk.action === 'CASCADE' || fk.action === 'SET NULL');
    if (cascade.length > 1) {
      problems.push(
        `1785  ${table} -> ${ref}: ${cascade.length} duong cascade ` +
          `(${cascade.map((f) => `${f.action} ${f.name}`).join(', ')})`,
      );
    }
  }

  // ─── 2. Trung ten constraint ─────────────────────────────────────────
  for (const m of block.matchAll(/CONSTRAINT\s+(\w+)/gi)) {
    const name = m[1]!;
    const owner = constraintOwner.get(name);
    if (owner && owner !== table) {
      problems.push(`2714  Constraint "${name}" trung: ${owner} va ${table}`);
    } else {
      constraintOwner.set(name, table);
    }
  }

  // ─── 3. Cot trung reserved keyword ───────────────────────────────────
  // Chi cac dong truoc `CONSTRAINT` la dinh nghia cot.
  const columnPart = block.split(/\bCONSTRAINT\b/)[0] ?? '';
  for (const line of columnPart.split(/\r?\n/)) {
    // Cot da bo ngoac vuong `[values]` la da dung — bo qua de tranh canh bao gia.
    const m = line.match(
      /^\s*(\[?)(\w+)(\]?)\s+(nvarchar|varchar|bit|int|bigint|datetime2|date|decimal|float|text|nchar|ntext)\b/i,
    );
    if (!m) continue;
    if (m[1] === '[' && m[3] === ']') continue;
    const col = m[2]!.toLowerCase();
    if (TSQL_RESERVED.has(col) && !ACCEPTED_AS_COLUMN.has(col)) {
      problems.push(`156   ${table}.${m[2]} la RESERVED KEYWORD — can [${m[2]}]`);
    }
  }
}

// Index cung phai unique ten o pham vi database.
for (const m of src.matchAll(/CREATE\s+INDEX\s+(\w+)/gi)) {
  const name = m[1]!;
  if (constraintOwner.has(name)) {
    problems.push(`2714  INDEX "${name}" trung ten voi constraint`);
  } else {
    constraintOwner.set(name, 'index');
  }
}

if (problems.length === 0) {
  console.log(`OK — ${blocks.length} bang, ${constraintOwner.size} constraint/index, khong co loi MSSQL.`);
} else {
  console.log(`\n${problems.length} LOI:\n`);
  for (const p of problems) console.log(`  ${p}`);
  process.exitCode = 1;
}
