/**
 * Script kiem tra nhanh: bao ke bang + ban ghi migration.
 * Dung: npx tsx scripts/inspect-db.ts
 */
import 'dotenv/config';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  // `ds.query()` tra `any` — khai bao shape ro rang de ESLint khong lan truy
  // cap `any` va de doc kieu sai bi bat ngay.
  const tables = (await ds.query(
    "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
  )) as { TABLE_NAME: string }[];

  console.log(`\n=== BANG (${tables.length}) ===`);
  console.log(tables.map((r) => r.TABLE_NAME).join('\n'));

  const migrations = (await ds.query('SELECT name FROM migrations')) as { name: string }[];
  console.log('\n=== MIGRATIONS ===');
  console.log(migrations.map((m) => m.name).join('\n'));

  await ds.destroy();
}

main().catch((error: unknown) => {
  console.error('LOI:', error);
  process.exit(1);
});
