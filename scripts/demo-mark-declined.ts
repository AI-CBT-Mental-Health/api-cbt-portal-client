/**
 * One-shot DB script: mark the latest pending request from demo-client to
 * t-001 as `declined` so we can verify the §6.2 ranked-list exclusion.
 * Used by Playwright demo only — NOT part of verify-phase6.ts.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';

async function main() {
  const ds = AppDataSource;
  await ds.initialize();
  const action = process.argv[2] || 'decline';
  if (action === 'reset') {
    // Reset to pending (so we can re-trigger proper decline via API).
    const r = await ds
      .getRepository('ConnectionRequest')
      .createQueryBuilder()
      .update()
      .set({ status: 'pending', respondedAt: null, declineReason: null })
      .where("client_id = :cid AND counselor_id = :tid", {
        cid: 'demo-client',
        tid: 't-001',
      })
      .execute();
    console.log('Reset rows:', r.affected);
  } else {
    const result = await ds
      .getRepository('ConnectionRequest')
      .createQueryBuilder()
      .update()
      .set({
        status: 'declined',
        respondedAt: new Date(),
        declineReason: 'Phase 6 demo: simulated counselor decline',
      })
      .where("client_id = :cid AND counselor_id = :tid AND status = 'pending'", {
        cid: 'demo-client',
        tid: 't-001',
      })
      .execute();
    console.log('Updated rows:', result.affected);
  }
  await ds.destroy();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
