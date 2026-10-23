import 'dotenv/config';
import 'reflect-metadata';
import AppDataSource from '../data-source.js';
import { logger } from '../../core/logger/logger.js';

/**
 * CLI chay migration: `npm run migration:run`.
 *
 * Migration duoc auto-load qua glob `migrations/*.{ts,js}` trong
 * `data-source.ts`, nen khong can khai bao class nao o day. Moi file
 * them vao folder migrations/ deu duoc TypeORM pick up tu dong.
 */
async function main(): Promise<void> {
  const dataSource = await AppDataSource.initialize();

  const applied = await dataSource.runMigrations({ transaction: 'all' });
  logger.info({ applied: applied.map((m) => m.name) }, 'Migrations complete');

  if (await dataSource.showMigrations()) {
    logger.warn('There are still pending migrations');
  } else {
    logger.info('Schema is already up to date');
  }

  await dataSource.destroy();
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Migration failed');
  process.exit(1);
});
