import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  processor: null as null | ((job: unknown) => Promise<unknown>),
  workerClose: vi.fn(),
  queueClose: vi.fn(),
  on: vi.fn(),
  duplicate: vi.fn(),
  disconnect: vi.fn(),
  getRedis: vi.fn(),
}));
vi.mock('bullmq', () => ({
  Queue: class {
    close = mocks.queueClose;
  },
  Worker: class {
    constructor(_name: string, processor: (job: unknown) => Promise<unknown>) {
      mocks.processor = processor;
    }
    close = mocks.workerClose;
    on = mocks.on;
  },
}));
vi.mock('../../src/core/cache/coordinationRedis.js', () => ({
  getCoordinationRedis: mocks.getRedis,
}));
import { createOutboxWorker } from '../../src/core/queue/outboxWorker.js';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getRedis.mockResolvedValue({ duplicate: mocks.duplicate });
  mocks.duplicate.mockReturnValue({ disconnect: mocks.disconnect });
  mocks.workerClose.mockResolvedValue(undefined);
  mocks.queueClose.mockResolvedValue(undefined);
});

describe('outbox worker opt-in contract', () => {
  it('does not touch Redis or SQL when disabled', async () => {
    const handle = await createOutboxWorker({ enabled: false });
    expect(handle.enabled).toBe(false);
    expect(mocks.getRedis).not.toHaveBeenCalled();
    await handle.close();
  });

  it('requires explicitly registered transactional handlers before opening Redis', async () => {
    await expect(createOutboxWorker({ enabled: true })).rejects.toThrow('OUTBOX_HANDLERS_REQUIRED');
    expect(mocks.getRedis).not.toHaveBeenCalled();
  });

  it('uses an isolated worker connection and awaits in-flight work before disconnecting', async () => {
    const executeOnce = vi.fn().mockResolvedValue('completed');
    const handle = await createOutboxWorker({
      enabled: true,
      handlers: { 'notification.send': executeOnce },
    });
    expect(mocks.duplicate).toHaveBeenCalledWith(
      expect.objectContaining({ maxRetriesPerRequest: null }),
    );
    await mocks.processor!({
      name: 'notification.send',
      id: 'evt-1',
      data: { eventId: 'evt-1', aggregateId: 'u1' },
    });
    expect(executeOnce).toHaveBeenCalledWith({ eventId: 'evt-1', aggregateId: 'u1' });
    await handle.close();
    await handle.close();
    expect(mocks.workerClose).toHaveBeenCalledTimes(1);
    expect(mocks.disconnect).toHaveBeenCalledTimes(1);
    expect(mocks.workerClose.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.disconnect.mock.invocationCallOrder[0]!,
    );
  });

  it('rejects unknown events and mismatched or sensitive payloads without invoking a handler', async () => {
    const executeOnce = vi.fn();
    const handle = await createOutboxWorker({
      enabled: true,
      handlers: { 'notification.send': executeOnce },
    });
    for (const job of [
      { name: 'delete.account', id: 'evt-1', data: { eventId: 'evt-1', aggregateId: 'u1' } },
      { name: 'notification.send', id: 'evt-2', data: { eventId: 'evt-1', aggregateId: 'u1' } },
      {
        name: 'notification.send',
        id: 'evt-1',
        data: { eventId: 'evt-1', aggregateId: 'u1', profile: 'private' },
      },
    ])
      await expect(mocks.processor!(job)).rejects.toThrow();
    expect(executeOnce).not.toHaveBeenCalled();
    await handle.close();
  });

  it('propagates handler failures so BullMQ retries instead of acknowledging success', async () => {
    const executeOnce = vi.fn().mockRejectedValue(new Error('SQL unavailable'));
    const handle = await createOutboxWorker({
      enabled: true,
      handlers: { 'notification.send': executeOnce },
    });
    await expect(
      mocks.processor!({
        name: 'notification.send',
        id: 'evt-1',
        data: { eventId: 'evt-1', aggregateId: 'u1' },
      }),
    ).rejects.toThrow('SQL unavailable');
    await handle.close();
  });
});
