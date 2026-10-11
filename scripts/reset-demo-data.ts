/**
 * Reset demo-client connection_requests để Phase 2 fresh.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  const crCount = await ds.query<Array<{ c: number }>>(
    `SELECT COUNT(*) AS c FROM connection_requests WHERE client_id = 'demo-client'`,
  );
  console.log('connection_requests for demo-client before:', crCount[0]?.c);

  await ds.query(`DELETE FROM connection_requests WHERE client_id = 'demo-client'`);
  await ds.query(`DELETE FROM alerts WHERE counselor_id = 'demo-therapist'`);
  await ds.query(`UPDATE client_profiles SET assigned_counselor_id = NULL WHERE user_id = 'demo-client'`);

  const crCount2 = await ds.query<Array<{ c: number }>>(
    `SELECT COUNT(*) AS c FROM connection_requests WHERE client_id = 'demo-client'`,
  );
  console.log('connection_requests for demo-client after:', crCount2[0]?.c);

  console.log('Demo data cleaned.');
  await ds.destroy();
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
