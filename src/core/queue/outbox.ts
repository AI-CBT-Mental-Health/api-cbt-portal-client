import type { Job } from 'bullmq';

export interface OutboxEvent {
  id: string;
  eventType: string;
  aggregateId: string;
  attempts: number;
  claimToken: string;
}

export interface OutboxStore {
  claimPending(limit: number): Promise<OutboxEvent[]>;
  markDispatched(id: string, claimToken: string): Promise<void>;
  recordFailure(id: string, error: string, attempts: number, claimToken: string): Promise<void>;
}

export interface OutboxQueue {
  add(
    name: string,
    data: { eventId: string; aggregateId: string },
    options: {
      jobId: string;
      attempts: number;
      backoff: { type: 'exponential'; delay: number };
      removeOnComplete: boolean;
    },
  ): Promise<unknown>;
}

export interface OutboxDispatcher {
  dispatchBatch(): Promise<number>;
}

export function createOutboxDispatcher(
  store: OutboxStore,
  queue: OutboxQueue,
  batchSize = 50,
): OutboxDispatcher {
  return {
    async dispatchBatch(): Promise<number> {
      const events = await store.claimPending(batchSize);
      let dispatched = 0;
      for (const event of events) {
        let queued = false;
        try {
          await queue.add(
            event.eventType,
            { eventId: event.id, aggregateId: event.aggregateId },
            {
              jobId: event.id,
              attempts: 8,
              backoff: { type: 'exponential', delay: 1_000 },
              removeOnComplete: false,
            },
          );
          queued = true;
          await store.markDispatched(event.id, event.claimToken);
          dispatched += 1;
        } catch (error) {
          if (queued) throw error;
          await store.recordFailure(
            event.id,
            error instanceof Error ? error.message : String(error),
            event.attempts + 1,
            event.claimToken,
          );
        }
      }
      return dispatched;
    },
  };
}

export function outboxJobIsDuplicate(
  job: Pick<Job, 'id'>,
  completedEventIds: ReadonlySet<string>,
): boolean {
  return typeof job.id === 'string' && completedEventIds.has(job.id);
}
