/**
 * Harness dung chung cho integration test (supertest).
 *
 * Yeu cau: MSSQL container da healthy + migration da chay.
 * Khong co database -> test skip co bang `describe.skipIf` o tung file.
 */
import 'dotenv/config';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { AppDataSource } from '../../src/database/data-source.js';
import { logger } from '../../src/core/logger/logger.js';

// Test khong can log request/response — chi can loi that.
logger.level = process.env.TEST_LOG_LEVEL ?? 'silent';

let connected = false;

/**
 * Ket noi DB mot lan cho ca suite. Tra false neu khong ket noi duoc
 * (MSSQL chua san) de test file tu skip thay vi fail do mo truong.
 */
export async function ensureDatabase(): Promise<boolean> {
  if (connected) return true;
  if (AppDataSource.isInitialized) {
    connected = true;
    return true;
  }
  try {
    await AppDataSource.initialize();
    connected = true;
    return true;
  } catch (error) {
    logger.warn({ err: error }, 'Integration test: khong ket noi duoc MSSQL — se skip');
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
    connected = false;
  }
}

/** Express app da mount san DataSource — dung trong supertest. */
export function buildApp(): Express {
  return createApp(AppDataSource);
}

export const PREFIX = process.env.API_PREFIX ?? '/api/v1';
