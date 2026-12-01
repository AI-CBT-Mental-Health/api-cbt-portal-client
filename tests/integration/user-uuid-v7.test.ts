import { describe, expect, it, afterAll } from 'vitest';
import { getDb } from '../../src/database/db.js';
import { users } from '../../src/database/drizzle/schema.js';
import { isUuidV7, seedUserId } from '../../src/core/uuidV7.js';
import { closeDatabase, ensureDatabase } from './harness.js';

afterAll(closeDatabase);
describe('migrated user identities', () => {
  it('keeps every migrated account consistent with seed IDs', async () => {
    expect(await ensureDatabase()).toBe(true);
    const db = await getDb();
    const rows = await db.select().from(users);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(isUuidV7(row.id)).toBe(true);
      if (row.legacyUserId) expect(row.id).toBe(seedUserId(row.legacyUserId));
    }
  });
});
