import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { InitialSchema1700000000000 } from '../migrations/1700000000000-InitialSchema.js';
import { logger } from '../../core/logger/logger.js';

/**
 * CLI chay migration: `npm run migration:run`.
 *
 * Migration duoc gan truc tiep vao `migrations` cua DataSource tai day
 * (thay vi dua vao data-source.ts) de khong phai load file `.js` da bien
 * dich — `tsx` chay `.ts` nhung TypeORM migration loader mac dinh tim `.js`.
 */
async function main(): Promise<void> {
  const dataSource = await AppDataSource.initialize();
  dataSource.setOptions({ migrations: [InitialSchema1700000000000] });

  const applied = await dataSource.runMigrations({ transaction: 'all' });
  logger.info({ applied: applied.length }, 'Migrations complete');

  const hasPending = await dataSource.showMigrations();
  if (hasPending) {
    logger.warn('Van con migration chua duoc ap dung');
  }

  await dataSource.destroy();
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Migration failed');
  process.exit(1);
});
