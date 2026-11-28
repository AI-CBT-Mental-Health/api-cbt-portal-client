import { describe, expect, it, vi } from 'vitest';
import { MsSqlDialect } from 'drizzle-orm/mssql-core';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../../src/database/db.js';
import { createSqlOutboxStore } from '../../src/core/queue/outboxSqlStore.js';

function fixture(result: unknown = { recordset: [] }) {
  const execute = vi.fn().mockResolvedValue(result);
  const transaction = vi.fn(
    async (callback: (tx: { execute: typeof execute }) => Promise<unknown>) =>
      callback({ execute }),
  );
  const db = { execute, transaction } as unknown as Db;
  const store = createSqlOutboxStore(db);
  const query = () => new MsSqlDialect().sqlToQuery(execute.mock.calls.at(-1)![0] as SQL);
  return { execute, store, query };
}

describe('SQL outbox store contract (no migration execution)', () => {
  it('reads rows from the MSSQL recordset instead of losing claimed events', async () => {
    const rows = [
      {
        id: 'evt-1',
        eventType: 'notification.send',
        aggregateId: 'u1',
        attempts: 0,
        claimToken: 'lease-1',
      },
    ];
    const { store } = fixture({ recordset: rows });
    expect(await store.claimPending(20)).toEqual(rows);
  });

  it('claims pending or expired work atomically with a new ownership token', async () => {
    const { store, query } = fixture();
    await store.claimPending(20);
    const compiled = query();
    expect(compiled.sql).toContain('UPDLOCK, READPAST, ROWLOCK');
    expect(compiled.sql).toContain('lease_expires_at <= SYSUTCDATETIME()');
    expect(compiled.sql).toContain('claim_token');
    expect(compiled.params).toContain(20);
  });

  it('rejects invalid batch sizes before contacting SQL', async () => {
    const { store, execute } = fixture();
    for (const limit of [0, -1, 1.5, 1001, Number.NaN]) {
      await expect(store.claimPending(limit)).rejects.toThrow('INVALID_OUTBOX_BATCH_SIZE');
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it('only acknowledges work still owned by the supplied token', async () => {
    const { store, query } = fixture();
    await store.markDispatched('evt-1', 'lease-1');
    const compiled = query();
    expect(compiled.sql).toContain('claim_token =');
    expect(compiled.sql).toContain("status = 'processing'");
    expect(compiled.params).toContain('evt-1');
    expect(compiled.params).toContain('lease-1');
  });

  it('bounds retries and avoids persisting provider or personal error content', async () => {
    const { store, query } = fixture();
    await store.recordFailure('evt-1', 'private-provider-response', 8, 'lease-1');
    const compiled = query();
    expect(compiled.sql).toContain('claim_token =');
    expect(compiled.params).toContain('failed');
    expect(compiled.params).toContain('lease-1');
    expect(compiled.params).not.toContain('private-provider-response');
  });

  it('backs off transient errors and propagates database failures', async () => {
    const { store, execute, query } = fixture();
    await store.recordFailure('evt-1', 'offline', 3, 'lease-1');
    expect(query().params).toContain('pending');
    expect(query().params).toContain(8);
    execute.mockRejectedValueOnce(new Error('SQL unavailable'));
    await expect(store.claimPending(10)).rejects.toThrow('SQL unavailable');
  });
});
