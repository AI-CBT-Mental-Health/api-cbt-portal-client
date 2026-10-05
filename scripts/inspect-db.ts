/**
 * Script kiem tra nhanh: bao ke bang + ban ghi migration.
 * Dung: npx tsx scripts/inspect-db.ts
 */
import 'dotenv/config';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  const tables = await ds.query(
    "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
  );
  console.log(`\n=== BANG (${tables.length}) ===`);
  console.log(tables.map((r: { TABLE_NAME: string }) => r.TABLE_NAME).join('\n'));

  const migrations = await ds.query('SELECT name FROM migrations');
  console.log('\n=== MIGRATIONS ===');
  console.log(JSON.stringify(migrations, null, 2));

  await ds.destroy();
}

main().catch((error: unknown) => {
  console.error('LOI:', error);
  process.exit(1);
});
