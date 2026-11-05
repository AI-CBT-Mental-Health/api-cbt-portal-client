/**
 * db:clear — xoá toàn bộ data trong các bảng (KHÔNG reseed).
 * Chạy `npm run db:clear` trong terminal.
 *
 * ⚠ Dùng TRONG MÔI TRƯỜNG DEV/TEST. KHÔNG BAO GIỜ chạy trên production.
 *
 * Tại sao KHÔNG dùng `EXEC sp_MSforeachtable 'DELETE FROM ?'`
 * ----------------------------------------------------------------
 * `sp_MSforeachtable` chạy nội bộ qua dynamic SQL bên trong 1 proc con.
 * Proc con KHÔNG kế thừa `SET QUOTED_IDENTIFIER ON` từ connection —
 *   mặc định `OFF` khi exec proc.
 * Schema có indexed view / computed column / filtered index nên
 *   MSSQL bắt buộc `QUOTED_IDENTIFIER ON` cho mọi DML trên các bảng
 *   liên quan.
 * Hệ quả: `sp_MSforeachtable` fail với error 1934 ngay bảng đầu tiên.
 *
 * Cách fix: lấy danh sách bảng trong `app` (Node), rồi `DELETE` từng bảng
 * bằng statement trực tiếp. Mỗi DELETE là 1 batch trên connection hiện
 * tại — `QUOTED_IDENTIFIER` từ config mssql driver vẫn được giữ.
 *
 * Ngoài ra còn bật `QUOTED_IDENTIFIER ON` explicit ngay đầu connection
 * để phòng trường hợp driver không set mặc định.
 *
 * Khác với `db:reset`: script này CHỈ clear, KHÔNG spawn `npm run seed`.
 * Dùng khi muốn giữ DB trống để test edge case, hoặc tự seed bằng
 * script riêng.
 */
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { closeDb, getDbSync, type Db } from '../db.js';
import { rawRows } from '../drizzle/index.js';
import { logger } from '../../core/logger/logger.js';

interface TableRow {
  TABLE_SCHEMA: string;
  TABLE_NAME: string;
}

/**
 * Bảng ứng dụng mà `clearAllTables` / `assertDatabaseEmpty` cùng quan tâm.
 *
 * Cùng một nguồn danh sách cho cả clear và guard rỗng — nếu 2 nơi lệch
 * nhau thì guard có thể báo "rỗng" trong khi clear vẫn còn bảng cần xoá.
 *
 * Bị loại trừ:
 * - schema `sys`, `INFORMATION_SCHEMA` — bảng hệ thống của MSSQL.
 * - schema `drizzle` — ledger `__drizzle_migrations` của drizzle-kit. Bảng
 *   này GHI LẠI lịch sử migration, không phải dữ liệu ứng dụng: xoá nó
 *   sẽ làm `drizzle-kit migrate` chạy lại toàn bộ migration. Guard rỗng
 *   cũng loại nó để "DB rỗng" không bị hiểu sai là "chưa migrate".
 */
export async function listApplicationTables(db: Db): Promise<TableRow[]> {
  const listed = await db.execute(sql`
    SELECT TABLE_SCHEMA, TABLE_NAME
      FROM information_schema.tables
     WHERE TABLE_TYPE = 'BASE TABLE'
       AND TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'drizzle')
       AND TABLE_NAME NOT LIKE '%drizzle_migrations%'
     ORDER BY TABLE_SCHEMA, TABLE_NAME
  `);
  return rawRows<TableRow>(listed);
}

/**
 * Xoá toàn bộ data trong các bảng. Hàm này KHÔNG đóng pool
 * để caller có thể dùng tiếng connection nếu muốn (vd: gọi seed ngay
 * sau đó). Caller CHỊU TRÁCH NHIỆM đóng pool khi xong.
 */
export async function clearAllTables(db: Db): Promise<void> {
  logger.info('Enabling SET QUOTED_IDENTIFIER ON...');
  // Ép session hiện tại dùng QUOTED_IDENTIFIER ON trước khi chạy DML.
  // Driver không tự set option này; nếu thiếu, mọi DELETE trên
  // bảng có indexed view / computed col sẽ fail với error 1934.
  await db.execute(sql`SET QUOTED_IDENTIFIER ON`);

  logger.info('Disabling FK constraints to allow free-order table deletion...');
  // Tắt toàn bộ FK + CHECK constraint trên mọi bảng — chạy statement
  // trực tiếp trên connection hiện tại (KHÔNG qua sp_MSforeachtable).
  // `information_schema.tables` trả cột UPPERCASE theo chuẩn SQL
  // (TABLE_CATALOG / TABLE_SCHEMA / TABLE_NAME). Mặc dù table thật của
  // project dùng snake_case (qua SnakeNamingStrategy), schema INFORMATION_
  // SCHEMA vẫn giữ tên cột gốc của MSSQL.
  const allTables = await listApplicationTables(db);

  for (const { TABLE_SCHEMA, TABLE_NAME } of allTables) {
    await db.execute(
      sql.raw(
        `ALTER TABLE ${quoteIdent(TABLE_SCHEMA)}.${quoteIdent(TABLE_NAME)} NOCHECK CONSTRAINT ALL`,
      ),
    );
  }

  logger.info(`Deleting data in ${allTables.length} tables...`);
  let cleared = 0;
  const failures: string[] = [];
  for (const { TABLE_SCHEMA, TABLE_NAME } of allTables) {
    try {
      await db.execute(
        sql.raw(`DELETE FROM ${quoteIdent(TABLE_SCHEMA)}.${quoteIdent(TABLE_NAME)}`),
      );
      cleared += 1;
    } catch (error) {
      failures.push(`${TABLE_SCHEMA}.${TABLE_NAME}: ${(error as Error).message}`);
    }
  }
  logger.info({ cleared, total: allTables.length }, 'Seed data cleared.');

  logger.info('Re-enabling FK constraints...');
  for (const { TABLE_SCHEMA, TABLE_NAME } of allTables) {
    await db.execute(
      sql.raw(
        `ALTER TABLE ${quoteIdent(TABLE_SCHEMA)}.${quoteIdent(TABLE_NAME)} WITH CHECK CHECK CONSTRAINT ALL`,
      ),
    );
  }
  if (failures.length > 0) {
    throw new Error(`Could not clear ${failures.length} table(s): ${failures.join('; ')}`);
  }
}

/**
 * Bọc tên bảng trong `[]` để chống SQL injection.
 *
 * Tên bảng đến từ `information_schema` (nguồn hệ thống, không phải input
 * của user) nhưng vẫn quote cho đúng chuẩn và để không ai phải nghĩ tới
 * chuyện escape khi đọc code.
 */
function quoteIdent(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}

/** 1 bảng còn dữ liệu (dùng để báo lỗi cho dev). */
export interface NonEmptyTable {
  schema: string;
  table: string;
  rows: number;
}

/** Kết quả kiểm tra DB rỗng. */
export interface DatabaseEmptinessReport {
  /** `true` khi KHÔNG bảng ứng dụng nào còn dữ liệu. */
  empty: boolean;
  /** Danh sách bảng còn dữ liệu, sắp xếp ổn định theo schema → table. */
  nonEmpty: NonEmptyTable[];
  /** Tổng số dòng của tất cả bảng còn dữ liệu. */
  totalRows: number;
  /** Bảng không đếm được (vd: thiếu quyền) — KHÔNG làm hỏng cả lần kiểm tra. */
  errors: Array<{ schema: string; table: string; message: string }>;
}

/**
 * Kiểm tra DB ứng dụng có RỖNG hay không.
 *
 * Dùng làm chốt chặn cho `npm run seed`: seed KHÔNG được tự xoá dữ liệu,
 * nên nếu DB còn dữ liệu thì phải báo lỗi và từ chối chạy.
 *
 * ## Vì sao đọc CHUNG connection với `clearAllTables`
 *
 * Helper này dùng đúng connection pool mà caller đang dùng → không cần
 * DSN, không cần connection thứ hai.
 *
 * ## Vì sao dùng 1 query `UNION ALL` thay vì N query
 *
 * Mỗi `SELECT COUNT(*)` là 1 round-trip với DB. Với ~66 bảng ứng dụng thì
 * 66 round-trip chậm hơn nhiều so với 1 query gộp. Tên bảng trong query
 * đến từ `information_schema` (không phải input của user) và được quote
 * bằng `quoteIdent` trước khi nội suy.
 *
 * Nếu query gộp lỗi (một bảng không đếm được → cả batch fail) thì fallback
 * sang loop từng bảng để vẫn xác định được các bảng còn dữ liệu.
 *
 * @param db Connection Drizzle (caller chịu trách nhiệm đóng pool).
 */
export async function assertDatabaseEmpty(db: Db): Promise<DatabaseEmptinessReport> {
  const tables = await listApplicationTables(db);
  const errors: DatabaseEmptinessReport['errors'] = [];

  if (tables.length === 0) {
    return { empty: true, nonEmpty: [], totalRows: 0, errors };
  }

  let rows: Array<{ SCHEMA_NAME: string; TABLE_NAME: string; ROW_COUNT: number }> | undefined;

  // ─── Cách 1: 1 query UNION ALL (nhanh) ──────────────────────────────
  try {
    const unionParts = tables.map(
      ({ TABLE_SCHEMA, TABLE_NAME }) =>
        `SELECT '${TABLE_SCHEMA.replace(/'/g, "''")}' AS SCHEMA_NAME, ` +
        `'${TABLE_NAME.replace(/'/g, "''")}' AS TABLE_NAME, ` +
        `COUNT_BIG(*) AS ROW_COUNT FROM ${quoteIdent(TABLE_SCHEMA)}.${quoteIdent(TABLE_NAME)}`,
    );
    const result = await db.execute(sql.raw(unionParts.join(' UNION ALL ')));
    rows = rawRows<{ SCHEMA_NAME: string; TABLE_NAME: string; ROW_COUNT: number }>(result);
  } catch (error) {
    // Bảng nào đếm được sẽ được fallback tính ở vòng dưới.
    logger.warn(
      { err: error },
      'Unified COUNT(*) query failed — falling back to per-table counting',
    );
  }

  // ─── Cách 2: fallback — đếm từng bảng, bỏ qua bảng lỗi ────────────
  if (!rows || rows.length === 0) {
    rows = [];
    for (const { TABLE_SCHEMA, TABLE_NAME } of tables) {
      try {
        const result = await db.execute(
          sql.raw(
            `SELECT COUNT_BIG(*) AS ROW_COUNT FROM ${quoteIdent(TABLE_SCHEMA)}.${quoteIdent(TABLE_NAME)}`,
          ),
        );
        const [row] = rawRows<{ ROW_COUNT: number }>(result);
        rows.push({
          SCHEMA_NAME: TABLE_SCHEMA,
          TABLE_NAME: TABLE_NAME,
          ROW_COUNT: Number(row?.ROW_COUNT ?? 0),
        });
      } catch (error) {
        errors.push({
          schema: TABLE_SCHEMA,
          table: TABLE_NAME,
          message: (error as Error).message,
        });
      }
    }
  }

  const nonEmpty: NonEmptyTable[] = rows
    .filter((r) => Number(r.ROW_COUNT ?? 0) > 0)
    .map((r) => ({
      schema: String(r.SCHEMA_NAME),
      table: String(r.TABLE_NAME),
      rows: Number(r.ROW_COUNT ?? 0),
    }))
    // Sắp xếp ổn định: schema → table (tên), để message luôn giống nhau
    // cho cùng 1 trạng thái DB.
    .sort((a, b) => a.schema.localeCompare(b.schema) || a.table.localeCompare(b.table));

  const totalRows = nonEmpty.reduce((sum, t) => sum + t.rows, 0);

  return { empty: nonEmpty.length === 0, nonEmpty, totalRows, errors };
}

/** Số bảng tối đa liệt kê trong message lỗi (phần còn lại gom thành "... và N bảng khác"). */
export const NON_EMPTY_TABLE_PREVIEW_LIMIT = 5;

/**
 * Dựng message lỗi tiếng Việt khi DB chưa rỗng.
 *
 * Hàm thuần (không đụng DB) → test được trực tiếp.
 *
 * Format:
 * ```
 * DB chưa rỗng — không seed. Còn 7 bảng có dữ liệu (tổng 42 dòng):
 *   dbo.a (1 dòng), dbo.b (2 dòng), ... và 2 bảng khác.
 * Chạy `npm run db:clear` trước rồi chạy lại `npm run seed`.
 * ```
 */
export function buildNotEmptyDbMessage(input: {
  nonEmpty: NonEmptyTable[];
  totalRows: number;
}): string {
  const { totalRows } = input;

  // Sắp xếp ổn định (schema → table) để message luôn giống nhau cho cùng
  // 1 trạng thái DB, bất kể thứ tự caller truyền vào.
  const sorted = [...input.nonEmpty].sort(
    (a, b) => a.schema.localeCompare(b.schema) || a.table.localeCompare(b.table),
  );
  const tableCount = sorted.length;

  const preview = sorted
    .slice(0, NON_EMPTY_TABLE_PREVIEW_LIMIT)
    .map((t) => `${t.schema}.${t.table} (${t.rows} dòng)`)
    .join(', ');

  const rest = tableCount - Math.min(tableCount, NON_EMPTY_TABLE_PREVIEW_LIMIT);
  const tableList = rest > 0 ? `${preview}... và ${rest} bảng khác` : preview;

  return (
    `DB chưa rỗng — không seed. Còn ${tableCount} bảng có dữ liệu ` +
    `(tổng ${totalRows} dòng): ${tableList}. ` +
    'Chạy `npm run db:clear` trước rồi chạy lại `npm run seed`.'
  );
}

async function main(): Promise<void> {
  try {
    await clearAllTables(getDbSync());
    logger.info('✅ db:clear completed!');
  } finally {
    // Đóng pool dù clear có fail hay không — driver `node-mssql` dùng
    // `AutoPool`, không đóng tường minh thì process không thoát sạch.
    await closeDb();
  }
}

// Chỉ auto-invoke `main()` khi file này được chạy TRỰC TIẾP
// (`tsx src/database/cli/db-clear.ts` hoặc qua npm script `db:clear`).
// Khi bị import từ module khác (vd: `db-reset.ts` chỉ import hàm
// `clearAllTables`), main() KHÔNG được chạy — nếu không sẽ bị
// race condition trên singleton `dbInstance` vì cả 2 cùng dùng pool.
const isDirectRun = import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`;
if (isDirectRun) {
  main()
    .catch((error: unknown) => {
      logger.error({ err: error }, 'db:clear failed');
      process.exit(1);
    })
    .finally(() => {
      process.exit(0);
    });
}
