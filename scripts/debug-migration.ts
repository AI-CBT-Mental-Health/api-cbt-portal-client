/**
 * Script debug: xem migration da chay hay chua, co pending gi khong.
 *
 * Ghi chu ve TypeORM 1.x:
 *   - `DataSource.migrationsExecuted` va `MigrationInterface.timestamp` da bi
 *     go khoi — khong con cach doc trang thai truc tiep tren DataSource.
 *   - `setOptions({ migrations })` sau `initialize()` bi bo qua: chi build
 *     `migrations` trong `initialize()`. Migration da duoc gan san trong
 *     `data-source.ts` nen script nay khong can gan lai.
 *   - `runMigrations` khong co `dryRun` — chi co `transaction` va `fake`. Muon
 *     xem gi se chay ma khong ghi DB, hoi `showMigrations()` truoc.
 *
 * Chay: npx tsx scripts/debug-migration.ts
 */
import 'dotenv/config';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  console.log('declared migrations:', ds.migrations.map((m) => m.name));
  console.log('co migration pending:', await ds.showMigrations());

  await ds.destroy();
}

main().catch((error: unknown) => {
  console.error('ERR', error);
  process.exit(1);
});
