import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, type Db } from '../../src/database/db.js';
import { outboxEvents, outboxReceipts } from '../../src/database/drizzle/schema.js';
import { closeDatabase, ensureDatabase } from './harness.js';
import {
  getCoordinationRedis,
  closeCoordinationRedis,
} from '../../src/core/cache/coordinationRedis.js';
import { createOutboxDispatcher } from '../../src/core/queue/outbox.js';
import { createSqlOutboxStore } from '../../src/core/queue/outboxSqlStore.js';
import { createOutboxWorker, OUTBOX_QUEUE_NAME } from '../../src/core/queue/outboxWorker.js';

const docker = promisify(execFile);
const isolated = process.env.VERIFY_DOCKER_DISRUPTION === 'true';

describe.skipIf(!isolated)('outbox recovery on isolated Docker coordination Redis', () => {
  let db: Db;
  const eventId = randomUUID();
  const container = 'mind-verification-coordination-1';
  beforeAll(async () => {
    if (!process.env.REDIS_COORDINATION_URL?.includes(':6383')) {
      throw new Error('Disruption requires the isolated verification Redis on port 6383');
    }
    expect(await ensureDatabase()).toBe(true);
    db = await getDb();
  });
  afterAll(async () => {
    await docker('docker', ['start', container]);
    if (db) {
      await db.delete(outboxReceipts).where(eq(outboxReceipts.eventId, eventId));
      await db.delete(outboxEvents).where(eq(outboxEvents.id, eventId));
    }
    await closeCoordinationRedis();
    await closeDatabase();
  });

  it('retains SQL events during outage, retries a failed job and completes after Redis restart', async () => {
    await db.insert(outboxEvents).values({
      id: eventId,
      eventType: 'verification.retry',
      aggregateId: eventId,
      actorId: 'verification',
    });
    const redis = await getCoordinationRedis();
    const connection = redis.duplicate({ enableOfflineQueue: false, maxRetriesPerRequest: 1 });
    connection.on('error', () => undefined);
    const queue = new Queue(OUTBOX_QUEUE_NAME, { connection });
    let worker: Awaited<ReturnType<typeof createOutboxWorker>> | undefined;
    let attempts = 0;
    try {
      await queue.waitUntilReady();
      await docker('docker', ['stop', '--time', '1', container]);
      const dispatcher = createOutboxDispatcher(createSqlOutboxStore(db), queue);
      expect(await dispatcher.dispatchBatch()).toBe(0);
      const [retained] = await db.select().from(outboxEvents).where(eq(outboxEvents.id, eventId));
      expect(retained).toMatchObject({ status: 'pending', attempts: 1 });
      expect(
        await db.select().from(outboxReceipts).where(eq(outboxReceipts.eventId, eventId)),
      ).toHaveLength(0);
      await docker('docker', ['start', container]);
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        try {
          if ((await redis.ping()) === 'PONG' && (await connection.ping()) === 'PONG') break;
        } catch {
          /* Wait for container reconnect. */
        }
        await delay(100);
      }
      expect(await redis.ping()).toBe('PONG');
      worker = await createOutboxWorker({
        enabled: true,
        handlers: {
          'verification.retry': async (data) => {
            attempts++;
            if (attempts === 1) throw new Error('Synthetic transient failure');
            await db.insert(outboxReceipts).values({ eventId: data.eventId });
          },
        },
      });
      await delay(2100);
      await dispatcher.dispatchBatch();
      let completed = false;
      while (Date.now() < deadline) {
        completed =
          (await db.select().from(outboxReceipts).where(eq(outboxReceipts.eventId, eventId)))
            .length === 1;
        if (completed) break;
        await delay(100);
      }
      expect(completed).toBe(true);
      expect(attempts).toBe(2);
      expect((await queue.getJob(eventId))?.attemptsMade).toBe(2);
    } finally {
      await docker('docker', ['start', container]);
      await worker?.close();
      await (await queue.getJob(eventId))?.remove();
      await queue.close();
      connection.disconnect();
    }
  }, 60000);
});
