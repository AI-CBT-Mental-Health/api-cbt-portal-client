#!/usr/bin/env node
/**
 * Force-rerun một migration bằng cách xoá row trong `migrations` table.
 * Dùng khi cần chạy lại BackfillCourseImageByCategory sau khi đã fix
 * logic nhưng TypeORM skip vì migration đã được mark là applied.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { logger } from '../../core/logger/logger.js';

const MIGRATION_NAME = process.argv[2] ?? 'BackfillCourseImageByCategory1820000000000';

async function main(): Promise<void> {
  await AppDataSource.initialize();
  const result = await AppDataSource.query<{ affected?: number }>(
    `DELETE FROM migrations WHERE name = @0`,
    [MIGRATION_NAME],
  );
  logger.info(
    { name: MIGRATION_NAME, affected: result?.affected ?? result },
    'Forced migration re-run',
  );
  await AppDataSource.destroy();
}

main().catch((err) => {
  logger.error({ err }, 'Force re-run failed');
  process.exit(1);
});
