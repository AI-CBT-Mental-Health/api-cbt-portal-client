import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  // Orphan DF_cr_* constraints: rename them so the new migration's CREATE
  // TABLE can use the default names without conflict.
  const crConstraints = await ds.query<Array<{ name: string }>>(
    `SELECT name FROM sys.default_constraints WHERE name LIKE 'DF_cr_%'`,
  );
  for (const c of crConstraints) {
    try {
      await ds.query(`EXEC sp_rename @objname = @0, @newname = @1`, [
        c.name,
        `${c.name}_orphan_${Date.now()}`,
      ]);
      console.log(`Renamed orphan: ${c.name}`);
    } catch (e: unknown) {
      console.log(`Could not rename ${c.name}:`, (e as Error).message?.slice(0, 100));
    }
  }

  await ds.query(`DELETE FROM migrations WHERE name LIKE '%ConnectionRequests%'`);
  console.log('Done.');
  await ds.destroy();
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
