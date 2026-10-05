import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { InitialSchema1700000000000 } from '../migrations/1700000000000-InitialSchema.js';
import { logger } from '../../core/logger/logger.js';

/**
 * CLI chay migration: `npm run migration:run`.
 * Migration duoc dang ky thu cong de khong phai load file .js da compile
 * (tsx chay .ts nhung TypeORM migration loader tim file .js).
 */
async function main(): Promise<void> {
  const dataSource = await AppDataSource.initialize();
  await dataSource.runMigrations({
    migrations: [InitialSchema1700000000000],
    transaction: 'all',
  });

  const hasPending = await dataSource.showMigrations();
  logger.info({ hasPending }, 'Migrations complete');
  await dataSource.destroy();
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Migration failed');
  process.exit(1);
});
