import 'dotenv/config';
import { AppDataSource } from '../src/database/data-source.js';
import { InitialSchema1700000000000 } from '../src/database/migrations/1700000000000-InitialSchema.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();
  ds.setOptions({ migrations: [InitialSchema1700000000000] });

  console.log('hasPending:', await ds.showMigrations());

  const pending = ds.migrations.filter(
    (m) => ds.migrations.some((x) => x.name === m.name) && !ds.migrationsExecuted.includes(m.name),
  );
  console.log('known migrations:', ds.migrations.map((m) => `${m.name}@${m.timestamp}`));
  console.log('executed:', ds.migrationsExecuted);
  void pending;

  const applied = await ds.runMigrations({ transaction: 'all' });
  console.log('applied:', applied.map((m) => m.name));

  await ds.destroy();
}

main().catch((error: unknown) => {
  console.error('ERR', error);
  process.exit(1);
});
