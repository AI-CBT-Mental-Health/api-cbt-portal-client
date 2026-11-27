import { Worker, type Job } from 'bullmq';
import { z } from 'zod';
import { getCoordinationRedis } from '../cache/coordinationRedis.js';
import { logger } from '../logger/logger.js';

const jobDataSchema = z
  .object({
    eventId: z.string().min(1).max(64),
    aggregateId: z.string().min(1).max(64),
  })
  .strict();

export const OUTBOX_QUEUE_NAME = 'cbt-outbox-v1';

export interface OutboxJobData {
  eventId: string;
  aggregateId: string;
}

// Each handler must reauthorize and apply its effect plus event receipt in one SQL transaction.
export type TransactionalOutboxHandler = (data: OutboxJobData) => Promise<unknown>;

export interface OutboxWorkerOptions {
  enabled: boolean;
  handlers?: Readonly<Record<string, TransactionalOutboxHandler>>;
}

export interface OutboxWorkerHandle {
  enabled: boolean;
  close(): Promise<void>;
}

export async function createOutboxWorker(
  options: OutboxWorkerOptions,
): Promise<OutboxWorkerHandle> {
  if (!options.enabled) return { enabled: false, close: () => Promise.resolve() };
  const handlers = { ...options.handlers };
  if (Object.keys(handlers).length === 0) throw new Error('OUTBOX_HANDLERS_REQUIRED');
  const coordination = await getCoordinationRedis();
  const connection = coordination.duplicate({
    maxRetriesPerRequest: null,
    commandTimeout: undefined,
    enableOfflineQueue: true,
    lazyConnect: true,
  });
  connection.on?.('error', () => logger.warn('Outbox worker Redis connection error'));
  let worker: Worker;
  try {
    worker = new Worker(
      OUTBOX_QUEUE_NAME,
      async (job: Job) => {
        const data = jobDataSchema.parse(job.data);
        if (job.id !== data.eventId) throw new Error('OUTBOX_EVENT_ID_MISMATCH');
        if (!Object.prototype.hasOwnProperty.call(handlers, job.name)) {
          throw new Error('OUTBOX_EVENT_NOT_ALLOWED');
        }
        return handlers[job.name]!(data);
      },
      { connection, concurrency: 4 },
    );
    worker.on('error', () => logger.warn('Outbox worker error'));
    worker.on('failed', () => logger.warn('Outbox job failed; retry policy applies'));
  } catch (error) {
    connection.disconnect();
    throw error;
  }
  let closing: Promise<void> | undefined;
  return {
    enabled: true,
    close(): Promise<void> {
      closing ??= worker.close().then(() => {
        connection.disconnect();
      });
      return closing;
    },
  };
}
