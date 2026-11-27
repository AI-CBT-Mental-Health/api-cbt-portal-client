import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { getDbSync } from '../../src/database/db.js';
import { writeAiUsage } from '../../src/modules/ai/application/aiUsageLedger.js';
import { ensureDatabase, closeDatabase } from './harness.js';

describe('AI usage SQL ledger', () => {
  let available = false;
  const reservationId = `test-ledger:${randomUUID()}`;
  beforeAll(async () => {
    available = await ensureDatabase();
  });
  afterAll(async () => {
    if (available)
      await getDbSync().execute(
        sql`DELETE FROM [ai_usage_ledger] WHERE [reservation_id] = ${reservationId}`,
      );
    await closeDatabase();
  });
  it('records a reservation once under concurrent retries', async (context) => {
    if (!available) {
      context.skip();
      return;
    }
    const entry = {
      reservationId,
      feature: 'integration_test',
      reservedVnd: 100,
      chargedVnd: 25,
      estimated: false,
      status: 'completed' as const,
    };
    await Promise.all([writeAiUsage(entry), writeAiUsage(entry)]);
    const result = await getDbSync().execute(
      sql`SELECT COUNT(*) AS [total] FROM [ai_usage_ledger] WHERE [reservation_id] = ${reservationId}`,
    );
    expect(result.recordset[0]?.total).toBe(1);
  });
});
