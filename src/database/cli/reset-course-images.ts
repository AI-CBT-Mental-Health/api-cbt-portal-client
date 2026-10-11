#!/usr/bin/env node
/**
 * Reset course images về null để re-run BackfillCourseImageByCategory.
 * Dùng khi migration cũ set toàn bộ về default do thứ tự WHERE sai.
 *
 * Idempotent: chỉ reset các row đang có publicId thuộc folder courses.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { logger } from '../../core/logger/logger.js';

async function main(): Promise<void> {
  await AppDataSource.initialize();
  const result = await AppDataSource.query<{ affected?: number }>(
    `UPDATE courses
        SET image = NULL,
            image_public_id = NULL
      WHERE image_public_id LIKE 'mind-portal/seed/courses/%'`,
  );
  logger.info({ affected: result?.affected ?? result }, 'Reset course images');
  await AppDataSource.destroy();
}

main().catch((err) => {
  logger.error({ err }, 'Reset failed');
  process.exit(1);
});
