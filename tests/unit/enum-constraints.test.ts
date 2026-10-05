/**
 * Migration phai khai bao DUNG tap gia tri ma entity TypeScript cho phep.
 *
 * Ba loi lien quan da tung song song trong repo:
 *   - `dashboard.routes.ts` so sanh voi `'in-progress'` trong khi DB/feature
 *     dung `'in_progress'` -> bieu do hien thi 0, khong bao loi nao.
 *   - `QuizAssignment` entity + `CK_qa_status` dung underscore, nhung Zod
 *     `listQuizSchema` lai chap nhan `'in-progress'` -> filter rong.
 *   - `ProblemSolvingRecord` dung `'in-progress'` cho rieng no, tach khoi he
 *     enum chung cua phan con lai.
 *
 * TS khong bat loi o case 1 va 2: so sanh chuoi voi chuoi luon hop le, va Zod
 * enum sai van serialize duoc. Test nay la hang so voi type erasure.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENTITIES } from '../../src/database/entities/index.js';
import { getMetadataArgsStorage } from 'typeorm';

const MIGRATION = join(
  process.cwd(),
  'src',
  'database',
  'migrations',
  '1700000000000-InitialSchema.ts',
);

/**
 * Parse `CREATE TABLE` + `CHECK (col IN (...))` tu migration, theo bang.
 *
 * Khong dung regex don gian: trong migration, `CREATE TABLE` nam trong template
 * literal va dong bang `` )` `` chu khong phai `);` — regex `CREATE TABLE ...
 * \);` se khong match gi va bao "OK" gia.
 */
function parseChecks() {
  const sql = readFileSync(MIGRATION, 'utf8');
  /** @type {Map<string, Map<string, {constraint: string, column: string, values: Set<string>}>>} */
  const byTable = new Map();

  for (const t of sql.matchAll(/CREATE TABLE\s+(\w+)\s*\(/g)) {
    const table = t[1];
    // Can bang dau ngoac de lay dung phan than CREATE TABLE.
    let depth = 1;
    let i = t.index + t[0].length;
    for (; i < sql.length && depth > 0; i++) {
      if (sql[i] === '(') depth++;
      else if (sql[i] === ')') depth--;
    }
    const body = sql.slice(t.index + t[0].length, i - 1);

    /** @type {Map<string, {constraint: string, column: string, values: Set<string>}>} */
    const checks = new Map();
    for (const m of body.matchAll(
      /CONSTRAINT\s+(CK_\w+)\s+CHECK\s*\(([\s\S]*?)\)\s*(?:,|$)/g,
    )) {
      const constraint = m[1];
      const expr = m[2];
      if (!constraint || !expr) continue;
      if (!/\bIN\s*\(/.test(expr)) continue;
      // Cot co the co hoac khong co ngoac vuong: `status IN (...)` hay
      // `[status] IN (...)`. Chu hoa bang cach bo ngoac vuong truoc.
      const col = /(?:\[(\w+)\]|(\w+))\s+IN/.exec(expr);
      const column = (col?.[1] ?? col?.[2] ?? '').replace(/\[|\]/g, '');
      if (!column) continue;
      checks.set(column, {
        constraint,
        column,
        values: new Set([...expr.matchAll(/'([^']+)'/g)].map((v) => v[1] ?? '')),
      });
    }
    if (checks.size > 0) byTable.set(table, checks);
  }
  return byTable;
}

/**
 * Doc union string literal khai bao trong mot file entity.
 *
 * TypeScript xoa union type luc bien dich, nen phai doc source. Kiem tra theo
 * `name` trong `@Column` — `status` cua `User` va cua `Alert` la hai enum khac
 * nhau du cung ten.
 */
function readColumnUnion(entityName: string, column: string): string[] | null {
  const file = ENTITIES.find((e) => e.name === entityName);
  if (!file) return null;

  const source = readFileSync(
    join(process.cwd(), 'src', 'database', 'entities', `${file.name}.ts`),
    'utf8',
  );

  // Khop `@Column({ name: 'implementation_status', ... })` roi doc union
  // ngay tren dong do — tranh kiem tra `column` de nham voi property name.
  const pattern = new RegExp(
    `@Column\\(\\{[^}]*name:\\s*'${column}'[^}]*\\}\\)[\\s\\S]{0,200}?\\w+!:\\s*([^;]+);`,
  );
  const match = pattern.exec(source);
  const declared = match?.[1];
  if (!declared) return null;

  return [...declared.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '');
}

/** Ten bang thuc te cua entity, doc tu decorator `@Entity('...')`. */
function readTableName(entityName: string): string | null {
  const source = readFileSync(
    join(process.cwd(), 'src', 'database', 'entities', `${entityName}.ts`),
    'utf8',
  );
  return /@Entity\('(\w+)'\)/.exec(source)?.[1] ?? null;
}

const checksByTable = parseChecks();

/** Cot co CHECK constraint trong migration. */
function collectCheckedColumns() {
  const storage = getMetadataArgsStorage();
  const rows: {
    entity: string;
    table: string;
    column: string;
    constraint: string;
  }[] = [];

  for (const entry of storage.columns) {
    if (typeof entry.target === 'string') continue;
    const table = readTableName(entry.target.name);
    if (!table) continue;

    // CHECK constraint khoa theo TEN COT SQL, nen phai do `options.name`.
    // `entry.propertyName` la ten property TS (`implementationStatus`) va
    // `SnakeNamingStrategy` ap dung o runtime chu khong sua metadata — tra
    // cuu bang property se khong bao gio match.
    const column = String(entry.options.name ?? entry.propertyName);
    const found = checksByTable.get(table)?.get(column);
    if (!found) continue;

    rows.push({
      entity: entry.target.name,
      table,
      column: found.column,
      constraint: found.constraint,
    });
  }
  return rows;
}

const checkedColumns = collectCheckedColumns();

describe('enum khop giua entity va migration', () => {
  it('tim thay cot co CHECK constraint de so sanh', () => {
    // Neu parse hoac doc metadata that bai, test phai fail ngay thay vi
    // im lang bo qua.
    expect(checkedColumns.length).toBeGreaterThanOrEqual(10);
  });

  it('entity khai bao dung tap gia tri ma CHECK constraint cho phep', () => {
    const problems: string[] = [];

    for (const { entity, table, column, constraint } of checkedColumns) {
      const declared = readColumnUnion(entity, column);
      if (!declared) continue; // Cot khong khai bao union string -> bo qua.

      const allowed = checksByTable.get(table)?.get(column)?.values;
      if (!allowed) continue;

      for (const value of declared) {
        if (!allowed.has(value)) {
          problems.push(
            `${table}.${column} (${constraint}): entity "${entity}" cho phep "${value}" ` +
              `nhung DB chi chap nhan ${[...allowed].join(', ')}`,
          );
        }
      }
    }

    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('moi cot enum chi dung gia tri underscore', () => {
    // He enum chung cua he thong la underscore. Gia tri co dau gach (`in-progress`,
    // `not-started`) chi nen xuat hien o doc trong `run-seeds.ts` de chuan hoa
    // mock cu, khong nen nam trong entity/DB noi gia tri duoc ghi xuong.
    //
    // Ngoai le da biet: `no-show` la thuat ngu hanh chinh (buoi hen khong dien
    // ra), khong phai trang thai "dang chay" — giu nguyen de hieu nghiem ngh.
    const ALLOWED_HYPHEN = new Set(['no-show']);

    const mixed: string[] = [];
    for (const { entity, table, column } of checkedColumns) {
      for (const value of readColumnUnion(entity, column) ?? []) {
        if (value.includes('-') && !ALLOWED_HYPHEN.has(value)) {
          mixed.push(`${table}.${column} cua ${entity}: "${value}"`);
        }
      }
    }

    expect(
      mixed,
      `Cot enum con gia tri dau gach, can chuan hoa ve underscore:\n${mixed.join('\n')}`,
    ).toEqual([]);
  });
});

/**
 * So sanh chuoi trong route voi tap gia tri DB.
 *
 * TS khong bat loi khi so sanh chuoi voi chuoi: `a.status === 'in-progress'`
 * luon hop le kieu neu `status` la `string`, va Zod enum sai van serialize
 * duoc. Hai loi da xay ra cung mot kieu — ket qua la API tra ve rong ma
 * khong co bat ky loi nao, chi la so dem hien thi 0.
 */
describe('route dung dung tap gia tri DB', () => {
  /** Chuoi so sanh voi gia tri enum, theo bang. */
  const LITERALS = [
    { file: 'src/modules/dashboard/presentation/dashboard.routes.ts', value: 'in_progress' },
    { file: 'src/modules/quiz/presentation/quiz.routes.ts', value: 'in_progress' },
  ];

  /** Tap gia tri hop le cua `quiz_assignments.status` tu migration. */
  const quizStatuses = checksByTable.get('quiz_assignments')?.get('status')?.values;

  it('doc duoc tap gia tri quiz_assignments.status tu migration', () => {
    expect(quizStatuses && [...quizStatuses].sort()).toEqual([
      'assigned',
      'completed',
      'in_progress',
    ]);
  });

  it('route khong so sanh voi gia tri dang co dau gach', () => {
    const problems: string[] = [];

    for (const { file, value } of LITERALS) {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      // Gia tri sai co dau gach: `'in-progress'`, `` `in-progress` ``.
      for (const hyphen of source.matchAll(/'([a-z_]*-[a-z_-]*)'/g)) {
        if (!hyphen[1]) continue;
        const normalized = hyphen[1].replace(/-/g, '_');
        // Chi bao gia tri trung ten voi enum dang co — `no-show` la truong hop
        // hop le cua `therapy_sessions`, khong phai loi.
        if (quizStatuses?.has(normalized)) {
          problems.push(
            `${file}: so sanh voi "${hyphen[1]}" trong khi DB luu "${normalized}" ` +
              `— so sanh nay luon false, ket qua la rong/0`,
          );
        }
      }
      // Zod enum sai cung bi bo qua: enum chay runtime, khong loi type.
      if (value && !source.includes(`'${value}'`)) {
        problems.push(`${file}: khong thay gia tri "${value}" — enum Zod co the da lech`);
      }
    }

    expect(problems, problems.join('\n')).toEqual([]);
  });
});
