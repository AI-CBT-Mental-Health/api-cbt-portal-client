/**
 * Harness dung chung cho integration test (supertest).
 *
 * Yeu cau: MSSQL container da healthy + migration da chay.
 * Khong co database -> test skip co bang `describe.skipIf` o tung file.
 *
 * ## Pha 5 — chỉ còn Drizzle
 *
 * Harness trước đây khởi tạo **cả hai** client trỏ tới cùng một DB
 * (TypeORM `DataSource` cho module chưa migrate + Drizzle `Db` cho module
 * đã migrate). Nay toàn bộ module đã dùng Drizzle → chỉ còn 1 client.
 *
 * `ensureDatabase()` trả `false` nếu MSSQL không kết nối được, để test
 * file tự `skip` thay vì fail vì môi trường.
 */
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { closeDb, getDb, getDbSync } from '../../src/database/db.js';
import { logger } from '../../src/core/logger/logger.js';

// Test khong need log request/response — chi can loi that.
logger.level = process.env.TEST_LOG_LEVEL ?? 'silent';

let connected = false;

/**
 * Ket noi DB mot lan cho ca suite. Tra false neu khong ket noi duoc
 * (MSSQL chua san) de test file tu skip thay vi fail do mo truong.
 */
export async function ensureDatabase(): Promise<boolean> {
  if (connected) return true;

  // `getDb()` tao client lazily (pool mo o query dau tien) nen goi o day
  // chi de fail-fast neu connection string sai. `pingDb()` moi thuc su
  // mo socket nen can cho connection string dung de tao `Db`.
  try {
    const db = await getDb();
    await db.execute(sql`SELECT 1 AS ok`);
    connected = true;
    return true;
  } catch (error) {
    logger.warn({ err: error }, 'Integration test: could not connect to MSSQL — will skip');
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  // `closeDb()` tu dong swallow loi pool chua khoi tao.
  await closeDb().catch(() => undefined);
  connected = false;
}

/** Express app da mount san client Drizzle — dung trong supertest. */
export function buildApp(): Express {
  return createApp(getDbSync());
}

export const PREFIX = process.env.API_PREFIX ?? '/api/v1';