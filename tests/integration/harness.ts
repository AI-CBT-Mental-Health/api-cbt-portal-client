/**
 * Harness dung chung cho integration test (supertest).
 *
 * Yeu cau: MSSQL container da healthy + migration da chay.
 * Khong co database -> test skip co bang `describe.skipIf` o tung file.
 *
 * ## Pha 1 — hai client song song
 *
 * Harness khoi tao **ca hai** client tro toi cung DB:
 *
 * | Client | Module | Vai tro |
 * | ------ | ------ | ------ |
 * | TypeORM `DataSource` | `src/database/data-source.ts` | Module chua migrate (Pha 2–5) |
 * | Drizzle `Db` | `src/database/db.ts` | Module da migrate |
 *
 * `ensureDatabase()` tra true **chi khi ca hai** client ket noi duoc —
 * neu Drizzle fail ma TypeORM OK, test van chay de phat hien regression
 * cua module da migrate.
 */
import 'dotenv/config';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import AppDataSource from '../../src/database/data-source.js';
import { closeDb, getDb, getDbSync } from '../../src/database/db.js';
import { logger } from '../../src/core/logger/logger.js';

// Test khong can log request/response — chi can loi that.
logger.level = process.env.TEST_LOG_LEVEL ?? 'silent';

let typeormConnected = false;
let drizzleConnected = false;

/**
 * Ket noi DB mot lan cho ca suite. Tra false neu khong ket noi duoc
 * (MSSQL chua san) de test file tu skip thay vi fail do mo truong.
 */
export async function ensureDatabase(): Promise<boolean> {
  if (!typeormConnected) {
    if (AppDataSource.isInitialized) {
      typeormConnected = true;
    } else {
      try {
        await AppDataSource.initialize();
        typeormConnected = true;
      } catch (error) {
        logger.warn(
          { err: error },
          'Integration test: could not connect to MSSQL — will skip',
        );
        return false;
      }
    }
  }

  // Drizzle: best-effort. `getDb()` tao client lazily (pool mo o query
  // dau tien) nen goi o day chi de fail-fast neu connection string sai.
  if (!drizzleConnected) {
    try {
      await getDb();
      drizzleConnected = true;
    } catch (error) {
      logger.warn({ err: error }, 'Integration test: Drizzle client could not be initialized');
      return false;
    }
  }

  return true;
}

export async function closeDatabase(): Promise<void> {
  // Drizzle truoc: `closeDb()` tu dong swallow loi pool chua khoi tao.
  await closeDb().catch(() => undefined);
  drizzleConnected = false;

  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
    typeormConnected = false;
  }
}

/** Express app da mount san ca 2 client — dung trong supertest. */
export function buildApp(): Express {
  return createApp(AppDataSource, getDbSync());
}

export const PREFIX = process.env.API_PREFIX ?? '/api/v1';
