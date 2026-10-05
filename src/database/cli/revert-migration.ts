import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { logger } from '../../core/logger/logger.js';

/**
 * CLI rollback migration gan nhat: `npm run migration:revert`.
 *
 * KHONG goi `setOptions({ migrations })` — xem `run-migrations.ts`.
 */
async function main(): Promise<void> {
  const dataSource = await AppDataSource.initialize();

  await dataSource.undoLastMigration({ transaction: 'all' });
  logger.info('Reverted last migration');

  await dataSource.destroy();
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Migration revert failed');
  process.exit(1);
});
