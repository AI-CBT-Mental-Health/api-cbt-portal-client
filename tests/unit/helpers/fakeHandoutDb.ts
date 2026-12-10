/**
 * Fake Drizzle DB cho module handout-catalog.
 *
 * Mô phỏng đúng ranh giới mà `HandoutCatalogService` dùng:
 * - `select().top(n).from(table).where(condition)` (awaitable)
 * - `select().from(table).where(condition).orderBy(...)` (awaitable)
 * - `insert(table).output().values(values)` / `insert(table).values(values)`
 * - `update(table).set(values).where(condition)` và `.output()`
 *
 * Điều kiện SQL của Drizzle được đọc bằng cách duyệt `queryChunks` thành token
 * có thứ tự rồi parse lại cây biểu thức AND/OR theo dấu ngoặc. Cần parse đúng
 * cây (không chỉ so khớp tuyến tính) vì điều kiện list là
 * `deleted_at IS NULL AND (scope = 'global' OR (scope = 'personal' AND created_by_id = ?))`
 * — nếu bỏ qua nhóm OR, row đã soft-delete sẽ lọt vào kết quả và test mất ý nghĩa.
 */
import { auditLogs, handoutDefinitions } from '../../../src/database/drizzle/schema.js';
import type { Db } from '../../../src/database/db.js';

type Row = Record<string, unknown>;
type TableName = 'handoutDefinitions' | 'auditLogs';

export interface FakeHandoutTables {
  handoutDefinitions: Row[];
  auditLogs: Row[];
}

export interface FakeHandoutDb {
  db: Db;
  tables: FakeHandoutTables;
  operations: Array<{ op: 'insert' | 'update'; table: TableName; values: Row }>;
  failOn: (table: TableName | null) => void;
}

const TABLE_NAMES = new Map<unknown, TableName>([
  [handoutDefinitions, 'handoutDefinitions'],
  [auditLogs, 'auditLogs'],
]);

/** Cột nullable/default của DB thật để row insert qua fake giống row đọc về. */
const TABLE_DEFAULTS: Record<TableName, Row> = {
  handoutDefinitions: {
    category: 'general',
    duration: null,
    source: null,
    description: null,
    fields: null,
    fileUrl: null,
    filePublicId: null,
    fileName: null,
    fileSize: null,
    fileMime: null,
    scope: 'global',
    createdById: null,
    version: 1,
    deletedAt: null,
  },
  auditLogs: {
    metadata: null,
    ipAddress: null,
    userAgent: null,
  },
};

function tableName(table: unknown): TableName {
  const name = TABLE_NAMES.get(table);
  if (!name) throw new Error('Bảng không được hỗ trợ trong fake handout DB');
  return name;
}

type Token =
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'and' }
  | { kind: 'or' }
  | { kind: 'eq' }
  | { kind: 'isNull' }
  | { kind: 'isNotNull' }
  | { kind: 'column'; name: string }
  | { kind: 'param'; value: unknown }
  | { kind: 'dir'; dir: 'asc' | 'desc' };

function tokensFromText(text: string): Token[] {
  const out: Token[] = [];
  const pattern = /\(|\)|\bis not null\b|\bis null\b|\band\b|\bor\b|=|\basc\b|\bdesc\b/g;
  for (const match of text.matchAll(pattern)) {
    const value = match[0];
    if (value === '(') out.push({ kind: 'lparen' });
    else if (value === ')') out.push({ kind: 'rparen' });
    else if (value === 'and') out.push({ kind: 'and' });
    else if (value === 'or') out.push({ kind: 'or' });
    else if (value === '=') out.push({ kind: 'eq' });
    else if (value === 'is null') out.push({ kind: 'isNull' });
    else if (value === 'is not null') out.push({ kind: 'isNotNull' });
    else if (value === 'asc' || value === 'desc') out.push({ kind: 'dir', dir: value });
  }
  return out;
}

function flatten(part: unknown, tokens: Token[], seen: Set<unknown>): void {
  if (!part || typeof part !== 'object' || seen.has(part)) return;
  // `seen` là đường đi hiện tại (chống đệ quy vô hạn), không phải tập toàn cục:
  // cùng một column/param được tái sử dụng ở nhiều nhánh SQL khác nhau
  // (vd `scope` xuất hiện ở cả `scope = 'global'` lẫn `scope = 'personal'`),
  // nên phải bỏ khỏi `seen` khi duyệt xong nhánh.
  seen.add(part);
  const chunk = part as Record<string, unknown>;
  if (Array.isArray(chunk.queryChunks)) {
    for (const child of chunk.queryChunks) flatten(child, tokens, seen);
    seen.delete(part);
    return;
  }
  if (typeof chunk.name === 'string') {
    tokens.push({ kind: 'column', name: chunk.name });
    seen.delete(part);
    return;
  }
  if ('value' in chunk) {
    if ('encoder' in chunk || 'codec' in chunk || 'brand' in chunk) {
      tokens.push({ kind: 'param', value: chunk.value });
      seen.delete(part);
      return;
    }
    if (typeof chunk.value === 'string') {
      tokens.push(...tokensFromText(chunk.value));
      seen.delete(part);
      return;
    }
    tokens.push({ kind: 'param', value: chunk.value });
  }
  seen.delete(part);
}

function rowValue(row: Row, column: string): unknown {
  const key = column.replace(/_([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
  return row[key];
}

function matchesCondition(row: Row, condition?: unknown): boolean {
  if (!condition) return true;
  const tokens: Token[] = [];
  flatten(condition, tokens, new Set());

  let position = 0;
  const peek = (): Token | undefined => tokens[position];

  const parseAtom = (): boolean => {
    const token = peek();
    if (!token) return true;
    if (token.kind === 'column') {
      position += 1;
      const operator = peek();
      if (operator?.kind === 'isNull') {
        position += 1;
        return rowValue(row, token.name) == null;
      }
      if (operator?.kind === 'isNotNull') {
        position += 1;
        return rowValue(row, token.name) != null;
      }
      if (operator?.kind === 'eq') {
        position += 1;
        const param = peek();
        if (param?.kind === 'param') {
          position += 1;
          return rowValue(row, token.name) === param.value;
        }
      }
      return true;
    }
    position += 1;
    return true;
  };

  const parsePrimary = (): boolean => {
    if (peek()?.kind === 'lparen') {
      position += 1;
      const value = parseExpression();
      if (peek()?.kind === 'rparen') position += 1;
      return value;
    }
    return parseAtom();
  };

  const parseAnd = (): boolean => {
    let value = parsePrimary();
    while (peek()?.kind === 'and') {
      position += 1;
      const right = parsePrimary();
      value = value && right;
    }
    return value;
  };

  const parseExpression = (): boolean => {
    let value = parseAnd();
    while (peek()?.kind === 'or') {
      position += 1;
      const right = parseAnd();
      value = value || right;
    }
    return value;
  };

  return parseExpression();
}

function parseOrderSpec(spec: unknown): { column: string; dir: 'asc' | 'desc' } | null {
  const tokens: Token[] = [];
  flatten(spec, tokens, new Set());
  const column = tokens.find((token) => token.kind === 'column');
  const direction = tokens.find((token) => token.kind === 'dir');
  if (!column || column.kind !== 'column') return null;
  return { column: column.name, dir: direction?.kind === 'dir' ? direction.dir : 'asc' };
}

function sortRows(rows: Row[], specs: unknown[]): Row[] {
  const keys = specs
    .map(parseOrderSpec)
    .filter((key): key is { column: string; dir: 'asc' | 'desc' } => key !== null);
  return [...rows].sort((a, b) => {
    for (const { column, dir } of keys) {
      const left = rowValue(a, column);
      const right = rowValue(b, column);
      if (left === right) continue;
      const base =
        left == null ? -1 : right == null ? 1 : (left as never) < (right as never) ? -1 : 1;
      return dir === 'desc' ? -base : base;
    }
    return 0;
  });
}

function awaitable<T>(get: () => T) {
  return {
    then: (resolve: (value: T) => unknown) => Promise.resolve(resolve(get())),
  };
}

export function fakeHandoutDb(initial: Partial<FakeHandoutTables> = {}): FakeHandoutDb {
  const tables: FakeHandoutTables = {
    handoutDefinitions: (initial.handoutDefinitions ?? []).map((row) => ({ ...row })),
    auditLogs: (initial.auditLogs ?? []).map((row) => ({ ...row })),
  };
  const operations: FakeHandoutDb['operations'] = [];
  let failOnTable: TableName | null = null;

  const rowsFor = (table: unknown, condition?: unknown) =>
    tables[tableName(table)].filter((row) => matchesCondition(row, condition));

  const insertRow = (table: unknown, values: Row): Row => {
    const name = tableName(table);
    operations.push({ op: 'insert', table: name, values });
    if (failOnTable === name) throw new Error(`fake insert failed: ${name}`);
    const now = new Date().toISOString();
    const stored: Row = {
      ...TABLE_DEFAULTS[name],
      createdAt: now,
      updatedAt: now,
      ...values,
    };
    tables[name].push(stored);
    return { ...stored };
  };

  const updateRows = (table: unknown, values: Row, condition?: unknown): Row[] => {
    const name = tableName(table);
    operations.push({ op: 'update', table: name, values });
    if (failOnTable === name) throw new Error(`fake update failed: ${name}`);
    const updated: Row[] = [];
    for (const row of tables[name]) {
      if (!matchesCondition(row, condition)) continue;
      Object.assign(row, values);
      updated.push({ ...row });
    }
    return updated;
  };

  const db = {
    select: () => ({
      top: (limit: number) => ({
        from: (table: unknown) => ({
          where: (condition?: unknown) =>
            awaitable(() => rowsFor(table, condition).slice(0, limit)),
        }),
      }),
      from: (table: unknown) => ({
        where: (condition?: unknown) => {
          const base = awaitable(() => rowsFor(table, condition));
          return Object.assign(base, {
            orderBy: (...specs: unknown[]) =>
              awaitable(() => sortRows(rowsFor(table, condition), specs)),
          });
        },
      }),
    }),
    insert: (table: unknown) => ({
      output: () => ({
        values: (values: Row) => Promise.resolve([insertRow(table, values)]),
      }),
      values: (values: Row) => {
        insertRow(table, values);
        return Promise.resolve();
      },
    }),
    update: (table: unknown) => ({
      set: (values: Row) => ({
        where: (condition?: unknown) => {
          const run = () => updateRows(table, values, condition);
          return Object.assign(awaitable(run), { output: () => Promise.resolve(run()) });
        },
      }),
    }),
  };

  return {
    db: db as unknown as Db,
    tables,
    operations,
    failOn: (table) => {
      failOnTable = table;
    },
  };
}
