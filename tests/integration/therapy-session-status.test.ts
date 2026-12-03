import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { therapySessions } from '../../src/database/drizzle/schema.js';
import { getDb } from '../../src/database/db.js';
import { closeDatabase, ensureDatabase } from './harness.js';

describe('therapy session proposal database constraint', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
  });
  afterAll(closeDatabase);

  it('inserts a chat appointment awaiting client confirmation and rolls back the probe', async () => {
    const db = await getDb();
    await expect(
      db.transaction(async (tx) => {
        const [session] = await tx
          .insert(therapySessions)
          .output()
          .values({
            id: `status-test-${randomUUID()}`,
            title: 'Status regression test',
            scheduledAt: '2026-12-03T07:00:00.000Z',
            durationMin: 90,
            type: 'chat',
            status: 'proposed',
          });
        expect(session?.status).toBe('proposed');
        expect(session?.type).toBe('chat');
        throw new Error('ROLLBACK_STATUS_PROBE');
      }),
    ).rejects.toThrow('ROLLBACK_STATUS_PROBE');
  });

  it('accepts proposed appointments while preserving existing statuses', async () => {
    const db = await getDb();
    const result = await db.execute<{ definition: string }>(
      "SELECT definition FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID('dbo.therapy_sessions') AND name = 'CK_ts_status'",
    );
    const rows = result.recordset;
    expect(rows).toHaveLength(1);
    for (const status of [
      'proposed',
      'scheduled',
      'in_progress',
      'completed',
      'cancelled',
      'no-show',
    ]) {
      expect(rows[0]?.definition).toContain(`'${status}'`);
    }
  });
});
