import { describe, expect, it, vi } from 'vitest';
import { createOutboxDispatcher, outboxJobIsDuplicate } from '../../src/core/queue/outbox.js';

describe('outbox dispatcher', () => {
  it('does not acknowledge a queue publish when the SQL acknowledgement fails', async () => {
    const store = {
      claimPending: vi
        .fn()
        .mockResolvedValue([
          {
            id: 'evt-1',
            eventType: 'notification.send',
            aggregateId: 'u1',
            attempts: 0,
            claimToken: 'lease-1',
          },
        ]),
      markDispatched: vi.fn().mockRejectedValue(new Error('SQL offline')),
      recordFailure: vi.fn(),
    };
    const queue = { add: vi.fn().mockResolvedValue(undefined) };
    await expect(createOutboxDispatcher(store, queue).dispatchBatch()).rejects.toThrow(
      'SQL offline',
    );
    expect(store.recordFailure).not.toHaveBeenCalled();
  });

  it('normalizes non-Error queue failures', async () => {
    const store = {
      claimPending: vi
        .fn()
        .mockResolvedValue([
          {
            id: 'evt-1',
            eventType: 'notification.send',
            aggregateId: 'u1',
            attempts: 0,
            claimToken: 'lease-1',
          },
        ]),
      markDispatched: vi.fn(),
      recordFailure: vi.fn(),
    };
    await createOutboxDispatcher(store, {
      add: vi.fn().mockRejectedValue('offline'),
    }).dispatchBatch();
    expect(store.recordFailure).toHaveBeenCalledWith('evt-1', 'offline', 1, 'lease-1');
  });

  it('identifies known event receipts and does not confuse jobs without IDs', () => {
    const completed = new Set(['evt-1']);
    expect(outboxJobIsDuplicate({ id: 'evt-1' }, completed)).toBe(true);
    expect(outboxJobIsDuplicate({ id: 'evt-2' }, completed)).toBe(false);
    expect(outboxJobIsDuplicate({ id: undefined }, completed)).toBe(false);
  });
  it('publishes only identifier payloads and marks rows dispatched', async () => {
    const store = {
      claimPending: vi
        .fn()
        .mockResolvedValue([
          {
            id: 'evt-1',
            eventType: 'notification.send',
            aggregateId: 'user-1',
            attempts: 0,
            claimToken: 'lease-1',
          },
        ]),
      markDispatched: vi.fn().mockResolvedValue(undefined),
      recordFailure: vi.fn().mockResolvedValue(undefined),
    };
    const queue = { add: vi.fn().mockResolvedValue(undefined) };
    const dispatcher = createOutboxDispatcher(store, queue);
    expect(await dispatcher.dispatchBatch()).toBe(1);
    expect(queue.add).toHaveBeenCalledWith(
      'notification.send',
      { eventId: 'evt-1', aggregateId: 'user-1' },
      expect.objectContaining({ jobId: 'evt-1', attempts: 8, removeOnComplete: false }),
    );
    expect(store.markDispatched).toHaveBeenCalledWith('evt-1', 'lease-1');
  });
  it('records enqueue failure and continues with next batch invocation', async () => {
    const store = {
      claimPending: vi
        .fn()
        .mockResolvedValue([
          {
            id: 'evt-1',
            eventType: 'ai.long',
            aggregateId: 'job-1',
            attempts: 2,
            claimToken: 'lease-1',
          },
        ]),
      markDispatched: vi.fn(),
      recordFailure: vi.fn().mockResolvedValue(undefined),
    };
    const queue = { add: vi.fn().mockRejectedValue(new Error('redis offline')) };
    const dispatcher = createOutboxDispatcher(store, queue);
    expect(await dispatcher.dispatchBatch()).toBe(0);
    expect(store.recordFailure).toHaveBeenCalledWith('evt-1', expect.any(String), 3, 'lease-1');
    expect(store.markDispatched).not.toHaveBeenCalled();
  });
  it('does not enqueue when the SQL claim fails', async () => {
    const store = {
      claimPending: vi.fn().mockRejectedValue(new Error('sql offline')),
      markDispatched: vi.fn(),
      recordFailure: vi.fn(),
    };
    const queue = { add: vi.fn() };
    const dispatcher = createOutboxDispatcher(store, queue);
    await expect(dispatcher.dispatchBatch()).rejects.toThrow('sql offline');
    expect(queue.add).not.toHaveBeenCalled();
  });
});
