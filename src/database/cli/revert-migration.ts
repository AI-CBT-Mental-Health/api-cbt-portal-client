import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { InitialSchema1700000000000 } from '../migrations/1700000000000-InitialSchema.js';
import { logger } from '../../core/logger/logger.js';

/** CLI rollback migration gan nhat: `npm run migration:revert`. */
async function main(): Promise<void> {
  const dataSource = await AppDataSource.initialize();
  dataSource.setOptions({ migrations: [InitialSchema1700000000000] });

  await dataSource.undoLastMigration({ transaction: 'all' });
  logger.info('Reverted last migration');

  await dataSource.destroy();
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Migration revert failed');
  process.exit(1);
});
