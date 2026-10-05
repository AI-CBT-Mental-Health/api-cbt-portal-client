import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { logger } from '../../core/logger/logger.js';

/**
 * CLI chay migration: `npm run migration:run`.
 *
 * Migration da duoc gan truc tiep vao `migrations` cua DataSource tai
 * `data-source.ts` (thay vi dua vao CLI de khong phai load file `.js` da
 * bien dich — `tsx` chay `.ts` nhung TypeORM migration loader mac dinh
 * tim `.js`).
 *
 * KHONG goi `setOptions({ migrations })` o day: TypeORM 1.x chi build
 * `dataSource.migrations` trong `initialize()`, nen gan sau se bi bo qua.
 */
async function main(): Promise<void> {
  const dataSource = await AppDataSource.initialize();

  const applied = await dataSource.runMigrations({ transaction: 'all' });
  logger.info({ applied: applied.map((m) => m.name) }, 'Migrations complete');

  if (await dataSource.showMigrations()) {
    logger.warn('Van con migration chua duoc ap dung');
  } else {
    logger.info('Schema da dung moi nhat');
  }

  await dataSource.destroy();
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Migration failed');
  process.exit(1);
});
