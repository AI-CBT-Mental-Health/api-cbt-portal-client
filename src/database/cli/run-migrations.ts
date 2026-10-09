import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../data-source.js';
import { logger } from '../../core/logger/logger.js';
import { checkMigrationsRegistered } from './verify-migrations.js';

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
  // Guard 1: Fail-fast neu co migration file chua duoc import/dang ky.
  // TypeORM 1.x khong auto-discover file trong folder migrations/, nen
  // neu developer them file moi ma quen import → migration bi bo qua im
  // lặng → DB thieu schema → endpoint 500 khi runtime. Check nay phat
  // hien truoc khi ket noi DB (khoi ton connection pool).
  const guard = checkMigrationsRegistered();
  if (!guard.ok) {
    logger.error(
      { problems: guard.problems },
      'Migration registration mismatch — sua data-source.ts truoc khi chay migration:run',
    );
    process.exit(1);
  }
  logger.info(
    { files: guard.fileCount, registered: guard.registeredCount },
    'Migration registration OK',
  );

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
