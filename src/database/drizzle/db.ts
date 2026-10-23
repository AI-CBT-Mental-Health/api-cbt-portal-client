/**
 * Drizzle client singleton — Pha 0/1.
 *
 * ## API Drizzle 1.0 RC5
 *
 * Bản rc.5 đổi cách khởi tạo client:
 *
 * ```ts
 * // rc.4 (KHÔNG dùng nữa)
 * drizzle(url, { schema });
 *
 * // rc.5 (dùng cái này)
 * drizzle({ connection: url, relations });
 * ```
 *
 * `schema` (bản rc.4) chỉ còn dùng cho `db.query.*` nested relations, và
 * ở rc.5 nó được thay bằng `relations` — config đã resolve sẵn bằng
 * `defineRelations(schema, cb)` trong `relations.ts`.
 *
 * ## Connection string
 *
 * Driver `mssql@12` mặc định `encrypt: true` → sẽ fail với chứng thư tự
 * ký của container dev. Vì vậy connection string phải kèm
 * `?encrypt=false&trustServerCertificate=true`.
 *
 * `getMsSqlConnectionParams()` của Drizzle parse đúng 2 query param này
 * (không đọc `options` từ connection string).
 */
import { config as loadEnv } from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-mssql';
import { sql } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { relations } from './relations.js';

/**
 * Load biến môi trường.
 *
 * `dotenv/config` mặc định chỉ đọc `.env` — nhưng project dùng
 * `.env.development` (xem `npm run dev`). Nên thử theo thứ tự:
 * `.env.development` → `.env`.
 *
 * Biến đã có sẵn trong `process.env` (do `node --env-file=...` inject)
 * được giữ nguyên — `dotenv` không ghi đè.
 */
for (const envFile of ['.env.development', '.env']) {
  const envPath = resolve(process.cwd(), envFile);
  if (existsSync(envPath)) {
    loadEnv({ path: envPath });
    break;
  }
}

/**
 * Kiểu Drizzle client cho type-safe query.
 *
 * `drizzle({ connection, relations })` suy ra `TRelations` từ `relations`,
 * nên `db.query.users.findMany({ with: { ... } })` có type đầy đủ.
 *
 * Khai báo bằng `ReturnType<typeof drizzle<...>>` thay vì
 * `ReturnType<typeof createDb>` — nếu không, `Db` ↔ `createDb` thành
 * vòng tròn type (`TS2456: Type alias 'Db' circularly references itself`).
 */
export type Db = ReturnType<typeof createDbClient>;

/**
 * Tạo client Drizzle mới (chưa kết nối — pool tự kết nối lazy).
 *
 * Tách riêng khỏi `getDb()` để test có thể dựng client với connection
 * string riêng mà không đụng singleton.
 */
function createDbClient(connectionString: string) {
  return drizzle({ connection: connectionString, relations });
}

/**
 * Public wrapper của `createDbClient` — giữ hợp đồng cũ cho test
 * (`db.seam.test.ts` gọi `createDb(...)`).
 */
export function createDb(connectionString: string): Db {
  return createDbClient(connectionString);
}

let dbInstance: Db | null = null;

function buildConnectionString(): string {
  // Fail-fast nếu thiếu biến DB_*. Tương tự TypeORM.
  const required = ['DB_HOST', 'DB_USER', 'DB_NAME'] as const;
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(
      `[drizzle] Missing environment variables: ${missing.join(', ')}`,
    );
  }
  const user = encodeURIComponent(process.env.DB_USER!);
  const password = encodeURIComponent(process.env.DB_PASSWORD ?? '');
  const host = process.env.DB_HOST!;
  const port = process.env.DB_PORT ?? '1433';
  const database = process.env.DB_NAME!;
  return (
    `mssql://${user}:${password}@${host}:${port}/${database}` +
    `?encrypt=false&trustServerCertificate=true`
  );
}

/**
 * Lấy instance Drizzle client; tự khởi tạo nếu chưa có.
 *
 * Pha 1 gọi từ `server.ts` và `tests/integration/harness.ts`.
 */
export function getDb(): Promise<Db> {
  // `Promise.resolve().then(...)` thay vì `async` thuần: giữ được hợp đồng
  // "throw ⇒ reject" (test `db.seam.test.ts` kỳ vọng `rejects.toThrow`)
  // mà không cần `await` giả (pool của driver `node-mssql` là lazy —
  // `createDb()` không mở socket).
  return Promise.resolve().then(() => getDbSync());
}

/**
 * Lấy instance Drizzle client **đồng bộ** (không `await`).
 *
 * ## Vì sao cần
 *
 * Driver `node-mssql` dùng `AutoPool` — pool chỉ được tạo **lazy** ở lần
 * query đầu tiên. Nghĩa là `createDb()` KHÔNG mở socket, không cần async.
 *
 * `getDb()` là `async` chỉ vì lịch sử: ban đầu nó được thiết kế để "đảm
 * bảo client sẵn sàng" (Pha 1 gọi nó ở `server.ts` để fail-fast khi
 * connection string sai).
 *
 * Nhưng ở Pha 2, module đã migrate cần `Db` **đồng bộ** vì chúng được
 * khởi tạo trong hàm `createXxxRouter(db)` — hàm này KHÔNG được `async`
 * (nếu async thì `router.use()` trong `routes/index.ts` sẽ nhận Promise
 * thay vì Router → Express ném lỗi).
 *
 * Vì vậy `getDbSync()` là bản đồng bộ của `getDb()`:
 * - Đọc `process.env` → fail-fast nếu thiếu `DB_*` (giữ nguyên hành vi).
 * - Tạo client (pool lazy → không mở socket).
 * - Cache singleton giống `getDb()`.
 *
 * **Lưu ý**: `getDb()` và `getDbSync()` dùng **chung** `dbInstance` → gọi
 * cái nào trước cũng cho cùng 1 instance. `closeDb()` xoá cả hai.
 */
export function getDbSync(): Db {
  if (dbInstance) return dbInstance;
  const connectionString = buildConnectionString();
  dbInstance = createDb(connectionString);
  logger.info('[drizzle] Client initialized');
  return dbInstance;
}

/**
 * Mức isolation của transaction MSSQL.
 *
 * Tên theo chuẩn SQL Server (không phải tên viết tắt của Postgres).
 */
export type IsolationLevel =
  | 'read uncommitted'
  | 'read committed'
  | 'repeatable read'
  | 'serializable'
  | 'snapshot';

/**
 * Transaction wrapper — trả về kết quả của callback.
 *
 * Mặc định `read committed` (giống TypeORM). `raceTimeoutCron` và các
 * luồng cần chống race sẽ truyền `'serializable'`.
 */
export async function withTx<T>(
  fn: (tx: Db) => Promise<T>,
  isolationLevel: IsolationLevel = 'read committed',
): Promise<T> {
  const db = await getDb();
  return db.transaction(async (tx) => fn(tx as unknown as Db), {
    isolationLevel,
  });
}

/**
 * Đóng pool thật và giải phóng singleton.
 *
 * Driver `node-mssql` dùng `AutoPool` — pool chỉ được tạo lazily ở lần
 * query đầu tiên, và `AutoPool` KHÔNG tự đóng khi process thoát. Nếu
 * không đóng tường minh, mỗi lần chạy test/integration sẽ giữ socket mở
 * → rò rỉ handle và cảnh báo `Not closing the connection pool` của
 * `mssql`.
 *
 * Gọi từ shutdown handler (`server.ts`) và `afterAll` của test harness.
 */
export async function closeDb(): Promise<void> {
  const instance = dbInstance;
  dbInstance = null;
  if (!instance) return;

  try {
    // `$client` là `AutoPool`; `$instance()` trả về `mssql.ConnectionPool`.
    const pool = await instance.$client.$instance();
    await pool.close();
    logger.info('[drizzle] Pool closed');
  } catch (err) {
    // Pool chưa từng được tạo (không có query nào chạy) → không cần đóng.
    logger.debug({ err }, '[drizzle] Pool was never initialized; skipping close');
  }
}

/**
 * Health check đơn giản — kết nối vào `/health/ready`.
 *
 * Trả về `true` nếu SELECT 1 thành công trong vòng `timeoutMs`.
 */
export async function pingDb(timeoutMs = 5_000): Promise<boolean> {
  try {
    const db = await getDb();
    await Promise.race([
      db.execute(sql`SELECT 1 AS ok`),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), timeoutMs),
      ),
    ]);
    return true;
  } catch (err) {
    logger.warn({ err }, '[drizzle] ping failed');
    return false;
  }
}
