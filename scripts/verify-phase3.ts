/**
 * Verify script — Phase 3 audit + alert rows.
 * Chạy: `npx tsx scripts/verify-phase3.ts`
 */
import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source.js';

const ds = AppDataSource;
await ds.initialize();

console.log('=== Recent audit logs (connection_request) ===');
const audits = await ds.query(
  "SELECT TOP 10 action, entity_id, metadata, created_at FROM audit_logs WHERE entity = 'connection_request' ORDER BY created_at DESC",
);
for (const a of audits) {
  const md = a.metadata ? JSON.parse(a.metadata) : {};
  console.log(
    `${new Date(a.created_at).toISOString()} | ${a.action.padEnd(8)} | ${a.entity_id} | ${JSON.stringify(md)}`,
  );
}

console.log('\n=== Recent connection alerts ===');
const alerts = await ds.query(
  "SELECT TOP 5 id, type, title, severity, status, triggered_at FROM alerts WHERE type LIKE 'connection_%' ORDER BY triggered_at DESC",
);
for (const a of alerts) {
  console.log(
    `${a.id} | ${a.type.padEnd(20)} | "${a.title}" | severity=${a.severity} | status=${a.status} | ${new Date(a.triggered_at).toISOString()}`,
  );
}

console.log('\n=== Client profile (demo-client) ===');
const profile = await ds.query(
  "SELECT user_id, assigned_counselor_id, updated_at FROM client_profiles WHERE user_id = 'demo-client'",
);
for (const p of profile) {
  console.log(`${p.user_id} | assigned=${p.assigned_counselor_id} | ${new Date(p.updated_at).toISOString()}`);
}

await ds.destroy();
