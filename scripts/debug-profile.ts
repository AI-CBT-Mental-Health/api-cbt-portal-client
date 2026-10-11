import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  // Raw update
  const result: unknown = await ds.query(
    `UPDATE client_profiles SET assigned_counselor_id = @0 WHERE user_id = @1`,
    ['demo-therapist', 'demo-client'],
  );
  console.log('Update result:', result);

  // Read back
  const data = await ds.query<Array<{ user_id: string; assigned_counselor_id: string | null }>>(
    `SELECT user_id, assigned_counselor_id FROM client_profiles WHERE user_id = @0`,
    ['demo-client'],
  );
  console.log('After:', data);

  await ds.destroy();
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
