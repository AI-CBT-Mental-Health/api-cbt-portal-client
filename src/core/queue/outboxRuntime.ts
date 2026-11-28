import { Queue } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../../database/db.js';
import { aiDrafts, outboxEvents, outboxReceipts, users } from '../../database/drizzle/schema.js';
import { rawRows } from '../../database/drizzle/mssqlResult.js';
import { getCoordinationRedis } from '../cache/coordinationRedis.js';
import { logger } from '../logger/logger.js';
import { AuditService } from '../../modules/audit/application/AuditService.js';
import { AssistantContext } from '../../modules/ai/application/assistantContext.js';
import { createOutboxDispatcher } from './outbox.js';
import { createSqlOutboxStore } from './outboxSqlStore.js';
import { createOutboxWorker, OUTBOX_QUEUE_NAME, type OutboxJobData } from './outboxWorker.js';

export async function applySoapApproved(db: Db, data: OutboxJobData): Promise<void> {
  return db.transaction(
    async (tx) => {
      // Serialize a replay against the durable receipt, including the absent-key range.
      const receipts = await tx.execute(
        sql`SELECT event_id FROM outbox_receipts WITH (UPDLOCK, HOLDLOCK) WHERE event_id = ${data.eventId}`,
      );
      if (rawRows(receipts).length) return;
      const [event] = await tx
        .select()
        .from(outboxEvents)
        .where(
          and(eq(outboxEvents.id, data.eventId), eq(outboxEvents.aggregateId, data.aggregateId)),
        );
      if (!event || event.eventType !== 'soap.approved')
        throw new Error('OUTBOX_EVENT_NOT_ALLOWED');
      const [draft] = await tx.select().from(aiDrafts).where(eq(aiDrafts.id, data.aggregateId));
      if (!draft || draft.status !== 'approved' || draft.actorId !== event.actorId)
        throw new Error('OUTBOX_DRAFT_UNAVAILABLE');
      try {
        const [account] = await tx
          .select({ status: users.status, role: users.role, deletedAt: users.deletedAt })
          .from(users)
          .where(eq(users.id, event.actorId));
        if (account?.status !== 'active' || account.role !== 'therapist' || account.deletedAt)
          throw new Error('ACCESS_REVOKED');
        await new AssistantContext(tx as unknown as Db).assertClient(
          { id: event.actorId, role: 'therapist' },
          draft.clientId,
        );
      } catch (error) {
        if (
          !(error instanceof Error) ||
          (!('status' in error) && error.message !== 'ACCESS_REVOKED')
        )
          throw error;
        if ('status' in error && error.status !== 403 && error.status !== 404) throw error;
        // A late job must not expose clinical content after access is revoked.
        await tx.insert(outboxReceipts).values({ eventId: data.eventId });
        return;
      }
      await new AuditService(tx as unknown as Db).record({
        actorId: event.actorId,
        action: 'soap_approved',
        entity: 'ai_draft',
        entityId: draft.id,
        metadata: { version: draft.version, eventId: event.id },
      });
      await tx.insert(outboxReceipts).values({ eventId: data.eventId });
    },
    { isolationLevel: 'serializable' },
  );
}

export async function startOutboxRuntime(db: Db): Promise<{ close(): Promise<void> }> {
  const coordination = await getCoordinationRedis();
  const queueConnection = coordination.duplicate({
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
  queueConnection.on('error', () => logger.warn('Outbox producer Redis error'));
  const queue = new Queue(OUTBOX_QUEUE_NAME, { connection: queueConnection });
  const worker = await createOutboxWorker({
    enabled: true,
    handlers: { 'soap.approved': (data) => applySoapApproved(db, data) },
  });
  const dispatcher = createOutboxDispatcher(createSqlOutboxStore(db), queue);
  let pending: Promise<unknown> | undefined;
  const tick = () => {
    if (pending) return;
    pending = dispatcher
      .dispatchBatch()
      .catch((error: unknown) =>
        logger.warn({ err: error }, 'Outbox dispatch failed; SQL event retained'),
      )
      .finally(() => {
        pending = undefined;
      });
  };
  const timer = setInterval(tick, 1000);
  timer.unref();
  tick();
  return {
    async close() {
      clearInterval(timer);
      await pending;
      await worker.close();
      await queue.close();
      queueConnection.disconnect();
    },
  };
}
