/**
 * Mark existing migrations as applied without running them.
 * Use when DB schema exists but `migrations` table is empty.
 *
 * Usage: cd api-cbt-portal-client && npx tsx scripts/mark-migrations-applied.ts
 */
import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  const applied = [
    'InitialSchema1700000000000',
    'MakeQuizQuestionQuizIdNullable1770000000000',
  ];

  // TypeORM/MS SQL parameter binding khong support `@p0` trong cac query mau.
  // Dung parameterized query but escape index.
  for (const name of applied) {
    const existing = await ds.query<unknown[]>(`SELECT TOP 1 name FROM migrations WHERE name = @0`, [name]);
    if (existing.length === 0) {
      const ts = Date.now();
      await ds.query(`INSERT INTO migrations (timestamp, name) VALUES (@0, @1)`, [ts, name]);
      console.log(`Marked applied: ${name}`);
    } else {
      console.log(`Already applied: ${name}`);
    }
  }

  // Verify
  const rows = await ds.query<Array<{ name: string }>>(`SELECT name FROM migrations ORDER BY timestamp`);
  console.log('Applied migrations:', rows.map((r) => r.name));

  await ds.destroy();
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
