/**
 * Fake Drizzle DB cho module intake.
 *
 * Mô phỏng đúng ranh giới mà `IntakeService` dùng:
 * - `select().top(n).from(table).where(condition)` (awaitable)
 * - `insert(table).values(values)`
 * - `update(table).set(values).where(condition)`
 * - `transaction(callback, options)` với snapshot/rollback thật.
 *
 * Điều kiện SQL của Drizzle được đọc bằng cách duyệt `queryChunks` thành
 * chuỗi token có thứ tự (cột → toán tử → tham số), nhờ vậy phân biệt được
 * `deleted_at IS NULL`, `client_id = ?` và `status IN (...)` mà không cần
 * SQL Server thật.
 */
import { clientIntakes, intakeVersions, recommendationRuns } from '../../../src/database/drizzle/schema.js';
import type { Db } from '../../../src/database/db.js';

type Row = Record<string, unknown>;
type TableName = 'clientIntakes' | 'intakeVersions' | 'recommendationRuns';

export interface FakeIntakeTables {
  clientIntakes: Row[];
  intakeVersions: Row[];
  recommendationRuns: Row[];
}

export interface FakeIntakeDb {
  db: Db;
  tables: FakeIntakeTables;
  operations: Array<{ op: 'insert' | 'update'; table: TableName; values: Row }>;
  transactionOptions: () => unknown;
  failOn: (table: TableName | null) => void;
}

const TABLE_NAMES = new Map<unknown, TableName>([
  [clientIntakes, 'clientIntakes'],
  [intakeVersions, 'intakeVersions'],
  [recommendationRuns, 'recommendationRuns'],
]);

function tableName(table: unknown): TableName {
  const name = TABLE_NAMES.get(table);
  if (!name) throw new Error('Bảng không được hỗ trợ trong fake intake DB');
  return name;
}

type Token =
  | { type: 'column'; name: string }
  | { type: 'param'; value: unknown }
  | { type: 'list'; values: unknown[] }
  | { type: 'sql'; text: string };

function toToken(part: unknown): Token | null {
  if (!part || typeof part !== 'object') return null;
  const chunk = part as Record<string, unknown>;

  if (Array.isArray(chunk.queryChunks)) return null; // đi đệ quy tiếp

  if (typeof chunk.name === 'string') return { type: 'column', name: chunk.name };

  if ('value' in chunk) {
    // Tham số của Drizzle được bọc `{ value, encoder, codec, brand }`;
    // mảnh SQL chỉ là `{ value: ' = ' }`.
    if ('encoder' in chunk || 'codec' in chunk || 'brand' in chunk) {
      return { type: 'param', value: chunk.value };
    }
    if (typeof chunk.value === 'string') return { type: 'sql', text: chunk.value };
    return { type: 'param', value: chunk.value };
  }

  const keys = Object.keys(chunk);
  if (keys.length > 0 && keys.every((key) => /^\d+$/.test(key))) {
    // Phần tử list của `inArray` là tham số đã bọc `{ value, encoder, ... }`.
    const values = keys.map((key) => {
      const entry = chunk[key] as Record<string, unknown> | undefined;
      if (entry && typeof entry === 'object' && 'encoder' in entry) return entry.value;
      return entry;
    });
    return { type: 'list', values };
  }
  return null;
}

function flatten(part: unknown, tokens: Token[], seen: Set<unknown>): void {
  if (!part || typeof part !== 'object' || seen.has(part)) return;
  seen.add(part);
  const chunk = part as Record<string, unknown>;
  if (Array.isArray(chunk.queryChunks)) {
    for (const child of chunk.queryChunks) flatten(child, tokens, seen);
    return;
  }
  const token = toToken(part);
  if (token) tokens.push(token);
}

function rowValue(row: Row, column: string): unknown {
  const key = column.replace(/_([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
  return row[key];
}

function matchesCondition(row: Row, condition?: unknown): boolean {
  if (!condition) return true;
  const tokens: Token[] = [];
  flatten(condition, tokens, new Set());

  let column: string | null = null;
  for (const token of tokens) {
    if (token.type === 'column') {
      column = token.name;
      continue;
    }
    if (token.type === 'param') {
      if (column && rowValue(row, column) !== token.value) return false;
      column = null;
      continue;
    }
    if (token.type === 'list') {
      if (column && !token.values.includes(rowValue(row, column))) return false;
      column = null;
      continue;
    }
    if (/is null/i.test(token.text) && column) {
      if (rowValue(row, column) != null) return false;
      column = null;
    }
  }
  return true;
}

function awaitable<T>(get: () => T) {
  return {
    then: (resolve: (value: T) => unknown) => Promise.resolve(resolve(get())),
  };
}

export function fakeIntakeDb(initial: Partial<FakeIntakeTables> = {}): FakeIntakeDb {
  const tables: FakeIntakeTables = {
    clientIntakes: (initial.clientIntakes ?? []).map((row) => ({ ...row })),
    intakeVersions: (initial.intakeVersions ?? []).map((row) => ({ ...row })),
    recommendationRuns: (initial.recommendationRuns ?? []).map((row) => ({ ...row })),
  };
  const operations: FakeIntakeDb['operations'] = [];
  let failOnTable: TableName | null = null;
  let transactionOptions: unknown = null;

  const createClient = () => ({
    select: () => ({
      top: (limit: number) => ({
        from: (table: unknown) => ({
          where: (condition?: unknown) =>
            awaitable(() =>
              tables[tableName(table)]
                .filter((row) => matchesCondition(row, condition))
                .slice(0, limit),
            ),
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: async (values: Row) => {
        const name = tableName(table);
        operations.push({ op: 'insert', table: name, values });
        if (failOnTable === name) throw new Error(`fake insert failed: ${name}`);
        tables[name].push({ ...values });
      },
    }),
    update: (table: unknown) => ({
      set: (values: Row) => ({
        where: async (condition?: unknown) => {
          const name = tableName(table);
          operations.push({ op: 'update', table: name, values });
          if (failOnTable === name) throw new Error(`fake update failed: ${name}`);
          for (const row of tables[name]) {
            if (matchesCondition(row, condition)) Object.assign(row, values);
          }
        },
      }),
    }),
  });

  const db = {
    ...createClient(),
    transaction: async (callback: (tx: unknown) => Promise<unknown>, options?: unknown) => {
      transactionOptions = options ?? null;
      const snapshot = structuredClone(tables);
      try {
        return await callback(createClient());
      } catch (error) {
        tables.clientIntakes = snapshot.clientIntakes;
        tables.intakeVersions = snapshot.intakeVersions;
        tables.recommendationRuns = snapshot.recommendationRuns;
        throw error;
      }
    },
  };

  return {
    db: db as unknown as Db,
    tables,
    operations,
    transactionOptions: () => transactionOptions,
    failOn: (table) => {
      failOnTable = table;
    },
  };
}
