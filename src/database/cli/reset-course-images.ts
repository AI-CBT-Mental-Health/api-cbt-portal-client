#!/usr/bin/env node
/**
 * Reset course images về null để re-run BackfillCourseImageByCategory.
 * Dùng khi migration cũ set toàn bộ về default do thứ tự WHERE sai.
 *
 * Idempotent: chỉ reset các row đang có publicId thuộc folder courses.
 */
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { closeDb, getDbSync } from '../db.js';
import { rowsAffected } from '../drizzle/index.js';
import { logger } from '../../core/logger/logger.js';

async function main(): Promise<void> {
  const db = getDbSync();
  const result = await db.execute(sql`
    UPDATE treatment_curricula
       SET image = NULL,
           image_public_id = NULL
     WHERE image_public_id LIKE 'mind-portal/seed/courses/%'
  `);
  logger.info({ affected: rowsAffected(result) }, 'Reset course images');
}

try {
  await main();
} catch (err) {
  logger.error({ err }, 'Reset failed');
  process.exitCode = 1;
} finally {
  // Driver `node-mssql` dùng `AutoPool` — không đóng tường minh thì
  // process không thoát sạch.
  await closeDb();
}