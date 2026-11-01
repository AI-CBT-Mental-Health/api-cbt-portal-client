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
  const listed = await db.execute(sql`
    SELECT TABLE_SCHEMA, TABLE_NAME
      FROM information_schema.tables
     WHERE TABLE_TYPE = 'BASE TABLE'
       AND TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'drizzle')
       AND TABLE_NAME NOT LIKE '%drizzle_migrations%'
     ORDER BY TABLE_SCHEMA, TABLE_NAME
  `);
  const allTables: TableRow[] = rawRows<TableRow>(listed);

  for (const { TABLE_SCHEMA, TABLE_NAME } of allTables) {
    await db.execute(
      sql.raw(
        `ALTER TABLE ${quoteIdent(TABLE_SCHEMA)}.${quoteIdent(TABLE_NAME)} NOCHECK CONSTRAINT ALL`,
      ),
    );
  }

  logger.info(`Deleting data in ${allTables.length} tables...`);
  let cleared = 0;
  for (const { TABLE_SCHEMA, TABLE_NAME } of allTables) {
    try {
      await db.execute(
        sql.raw(`DELETE FROM ${quoteIdent(TABLE_SCHEMA)}.${quoteIdent(TABLE_NAME)}`),
      );
      cleared += 1;
    } catch (error) {
      // Một số bảng có thể không cho DELETE (vd: bảng many-to-many chỉ có
      // composite PK và đã trống) — log warning rồi tiếp tục.
      logger.warn(
        { table: `${TABLE_SCHEMA}.${TABLE_NAME}`, err: (error as Error).message },
        'Skipped table that could not be cleared',
      );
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
const isDirectRun =
  import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`;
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
