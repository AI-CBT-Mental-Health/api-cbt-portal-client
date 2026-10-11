/**
 * Apply Phase 4 DB migration: extend therapy_sessions.status enum thêm 'proposed'.
 * Chạy 1 lần rồi tự delete. Hoặc dùng TypeORM migration: tsx src/database/migration-runner.ts
 *
 * Usage: node --env-file=.env --import tsx scripts/apply-phase4-migration.ts
 */
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';

async function main(): Promise<void> {
  const ds = await AppDataSource.initialize();

  console.log('Dropping old CK_ts_status...');
  await ds.query(`ALTER TABLE therapy_sessions DROP CONSTRAINT CK_ts_status`);

  console.log('Adding new CK_ts_status with proposed...');
  await ds.query(
    `ALTER TABLE therapy_sessions ADD CONSTRAINT CK_ts_status
       CHECK (status IN ('scheduled','proposed','in_progress','completed','cancelled','no-show'))`,
  );

  console.log('Inserting migration record...');
  const existing = await ds.query<Array<{ name: string }>>(
    `SELECT TOP 1 name FROM migrations WHERE name = @0`,
    ['AddProposedStatusToTherapySessions1746800000000'],
  );
  if (existing.length === 0) {
    await ds.query(
      `INSERT INTO migrations (timestamp, name) VALUES (@0, @1)`,
      [Date.now(), 'AddProposedStatusToTherapySessions1746800000000'],
    );
    console.log('Migration recorded');
  } else {
    console.log('Migration already recorded');
  }

  console.log('Verifying constraint...');
  const rows = await ds.query<Array<{ CHECK_CLAUSE: string }>>(
    `SELECT CHECK_CLAUSE FROM INFORMATION_SCHEMA.CHECK_CONSTRAINTS WHERE CONSTRAINT_NAME = 'CK_ts_status'`,
  );
  console.log('New CHECK clause:', rows[0]?.CHECK_CLAUSE);

  await ds.destroy();
  console.log('\nDONE — Phase 4 migration applied');
}

main().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
