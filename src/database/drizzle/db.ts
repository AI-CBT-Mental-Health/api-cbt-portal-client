/**
 * Drizzle client singleton — Pha 0.
 *
 * Pha 1 (dual-client) sẽ gọi từ `server.ts` và `tests/integration/harness.ts`.
 *
 * Strategy: truyền `connectionString` cho Drizzle, nó tự tạo AutoPool.
 * Khi Phase 1 cần chung pool với TypeORM hoặc phải customize pool (max,
 * idleTimeout), ta sẽ chuyển sang overload `drizzle({ client: pool })`.
 *
 * Trong Pha 0, file này chỉ là schema compile + lazy initialization helper
 * để code import không vỡ. Runtime thực (MSSQL container) do Pha 1 verify.
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-mssql';
import { sql } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { schema } from './schema.js';

/** Kieu Drizzle client cho type-safe query (Pha 1 hơn hóa cụ thể). */
export type Db = ReturnType<typeof drizzle<typeof schema>>;

let dbInstance: Db | null = null;

function buildConnectionString(): string {
  // Fail-fast neu thieu bien DB_*. Tuong tu TypeORM.
  const required = ['DB_HOST', 'DB_USER', 'DB_NAME'] as const;
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(
      `[drizzle] Thieu bien moi truong: ${missing.join(', ')}`,
    );
  }
  const user = encodeURIComponent(process.env.DB_USER!);
  const password = encodeURIComponent(process.env.DB_PASSWORD ?? '');
  const host = process.env.DB_HOST!;
  const port = process.env.DB_PORT ?? '1433';
  const database = process.env.DB_NAME!;
  return `mssql://${user}:${password}@${host}:${port}/${database}`;
}

/**
 * Lay instance Drizzle client; tu khoi tao neu chua co.
 * Pha 1 se goi tu `server.ts` va `tests/integration/harness.ts`.
 */
export async function getDb(): Promise<Db> {
  if (dbInstance) return dbInstance;
  const connectionString = buildConnectionString();
  dbInstance = drizzle(connectionString, { schema });
  logger.info('[drizzle] Client initialized');
  return dbInstance;
}

/**
 * Transaction wrapper — tra ve callback ket qua.
 * Caller kiem tra `isolationLevel` tuy theo nhu cau (SERIALIZABLE cho race,
 * READ COMMITTED mac dinh).
 */
export async function withTx<T>(
  fn: (tx: Db) => Promise<T>,
  _isolationLevel?: 'READ_COMMITTED' | 'SERIALIZABLE',
): Promise<T> {
  const db = await getDb();
  // `db.transaction(async (tx) => {...})` tra ve Promise<T> voi mac dinh
  // READ COMMITTED. Pha 1 se them tuy chon isolation neu raceTimeoutCron
  // can SERIALIZABLE.
  return db.transaction(async (tx) => fn(tx as unknown as Db));
}

/**
 * Dong pool. Goi tu shutdown handler.
 * Phase 0 chua co pool (client hoan), nen chi clear singleton.
 */
export async function closeDb(): Promise<void> {
  dbInstance = null;
}

/**
 * Health check don gian — Pha 1 se noi vao `/health/ready`.
 *
 * Tra ve `true` neu SELECT 1 thanh cong trong vong 5s.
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
