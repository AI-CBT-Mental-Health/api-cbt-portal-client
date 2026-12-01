import { afterAll, beforeAll, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { auditLogs, users } from '../../src/database/drizzle/schema.js';
import { AuditService } from '../../src/modules/audit/application/AuditService.js';

const actor = 'audit-pagination-test-user';
const ids = ['audit-pagination-test-1', 'audit-pagination-test-2', 'audit-pagination-test-3'];
beforeAll(async () => {
  expect(await ensureDatabase()).toBe(true);
  const db = await getDb();
  await db.delete(auditLogs).where(inArray(auditLogs.id, ids));
  await db.delete(users).where(eq(users.id, actor));
  await db
    .insert(users)
    .values({
      id: actor,
      email: `${actor}@test.local`,
      passwordHash: 'test',
      fullName: 'Test',
      nickname: 'Bông',
      uniqueCode: '@audit-pagination-test',
      role: 'client',
    });
  await db
    .insert(auditLogs)
    .values(
      ids.map((id, index) => ({
        id,
        actorId: actor,
        entity: 'pagination-test',
        entityId: 'target',
        action: index === 2 ? 'login' : 'update_user',
        createdAt: '2026-12-01T10:00:00.000Z',
      })),
    );
});
afterAll(async () => {
  const db = await getDb();
  await db.delete(auditLogs).where(inArray(auditLogs.id, ids));
  await db.delete(users).where(eq(users.id, actor));
  await closeDatabase();
});
it('returns every row across stable pages with identity and total', async () => {
  const service = new AuditService(await getDb());
  const filters = { actorId: actor, limit: 2, from: '2026-12-01', to: '2026-12-01' };
  const first = await service.listWithTotal({ ...filters, page: 1 });
  const second = await service.listWithTotal({ ...filters, page: 2 });
  expect(first.total).toBe(3);
  expect(first.rows).toHaveLength(2);
  expect(second.rows).toHaveLength(1);
  expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(3);
  expect(first.rows[0]).toMatchObject({
    actorFullName: 'Test',
    actorName: 'Bông',
    actorCode: '@audit-pagination-test',
  });
  expect((await service.listWithTotal({ ...filters, action: 'login' })).total).toBe(1);
  for (const actorQuery of ['Test', 'Bông', '@audit-pagination-test', actor]) {
    const result = await service.listWithTotal({
      entity: 'pagination-test',
      actorQuery,
      limit: 20,
    });
    expect(result.total).toBe(3);
  }
  expect(
    (await service.listWithTotal({ entity: 'pagination-test', actorQuery: 'missing-actor' })).total,
  ).toBe(0);
});
