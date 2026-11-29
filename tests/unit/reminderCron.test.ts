import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exercises } from '../../src/database/drizzle/schema.js';
import type { Db } from '../../src/database/db.js';
const mocks = vi.hoisted(() => ({ lease: vi.fn(), dispatch: vi.fn() }));
vi.mock('../../src/core/cache/distributedLease.js', () => ({ withDistributedLease: mocks.lease }));
vi.mock('../../src/modules/notifications/domain/notificationService.js', () => ({
  NotificationService: class {
    dispatch = mocks.dispatch;
  },
}));
import {
  startReminderCron,
  stopReminderCron,
} from '../../src/modules/notifications/application/reminderCron.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.lease.mockResolvedValue(false);
});
afterEach(() => {
  stopReminderCron();
  vi.useRealTimers();
});

describe('multi-instance reminder cron', () => {
  function leasedDatabase(assertOwned = vi.fn().mockResolvedValue(undefined)) {
    const session = {
      id: 's1',
      counselorId: null,
      clientId: 'c1',
      scheduledAt: new Date().toISOString(),
      type: 'online',
      title: 'Session',
    };
    const where = vi
      .fn()
      .mockResolvedValueOnce([session])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ n: 0 }]);
    const db = {
      select: vi.fn(() => ({
        from: vi.fn((table) => ({
          where: table === exercises ? vi.fn().mockResolvedValue([]) : where,
        })),
      })),
    };
    mocks.lease.mockImplementation(async (_name, _ttl, work) => {
      await work(assertOwned);
      return true;
    });
    return { db: db as unknown as Db, assertOwned };
  }
  it('handles both reminder windows, proposals and counterpart identities', async () => {
    const session = {
      id: 's2',
      counselorId: 't1',
      clientId: 'c1',
      scheduledAt: new Date().toISOString(),
      type: 'online',
      title: null,
    };
    const where = vi
      .fn()
      .mockResolvedValueOnce([session, { ...session, counselorId: null, clientId: null }])
      .mockResolvedValueOnce([session])
      .mockResolvedValueOnce([session])
      .mockResolvedValue([{ n: 0 }]);
    const identity = vi.fn().mockResolvedValue([{ nickname: 'Alias', uniqueCode: 'CODE' }]);
    const db = {
      select: vi.fn(() => ({
        from: vi.fn((table) => ({
          where: table === exercises ? vi.fn().mockResolvedValue([]) : where,
        })),
        top: vi.fn(() => ({ from: vi.fn(() => ({ where: identity })) })),
      })),
    };
    const assertOwned = vi.fn().mockResolvedValue(undefined);
    mocks.lease.mockImplementation(async (_name, _ttl, work) => {
      await work(assertOwned);
      return true;
    });
    startReminderCron(db as unknown as Db);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.dispatch).toHaveBeenCalledTimes(6);
    expect(assertOwned).toHaveBeenCalledTimes(6);
    expect(mocks.dispatch).toHaveBeenCalledWith('session_reminder_15m', expect.any(Object));
    expect(mocks.dispatch).toHaveBeenCalledWith('session_proposed', expect.any(Object));
    expect(mocks.dispatch).toHaveBeenCalledWith(
      'session_reminder_1h',
      expect.objectContaining({ userId: 't1', actionUrl: '/therapist/schedule' }),
    );
    expect(mocks.dispatch).toHaveBeenCalledWith(
      'session_reminder_1h',
      expect.objectContaining({ userId: 'c1', actionUrl: '/client/sessions' }),
    );
  });
  it('dispatches a deadline reminder only for pending assignments', async () => {
    const where = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'e1', clientId: 'c1', dueDate: '2026-11-29', status: 'assigned' },
      ])
      .mockResolvedValue([{ n: 0 }]);
    const db = { select: vi.fn(() => ({ from: vi.fn(() => ({ where })) })) };
    mocks.lease.mockImplementation(async (_name, _ttl, work) => {
      await work(vi.fn());
      return true;
    });
    startReminderCron(db as unknown as Db);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.dispatch).toHaveBeenCalledWith(
      'exercise_due_soon',
      expect.objectContaining({
        userId: 'c1',
        actionUrl: '/client/sessions?tab=mine&exerciseId=e1',
      }),
    );
  });
  it('does not dispatch when the reminder already has a recent log', async () => {
    const { db } = leasedDatabase();
    // eslint-disable-next-line @typescript-eslint/unbound-method -- The database select is a vi.fn test double.
    const select = vi.mocked(db.select);
    const original = select.getMockImplementation()!;
    select
      .mockImplementationOnce(original)
      .mockImplementationOnce(original)
      .mockImplementationOnce(original);
    select.mockImplementation(
      () =>
        ({ from: () => ({ where: () => Promise.resolve([{ n: 1 }]) }) }) as unknown as ReturnType<
          Db['select']
        >,
    );
    startReminderCron(db);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it('checks current lease ownership before dispatching each recipient', async () => {
    const { db, assertOwned } = leasedDatabase();
    startReminderCron(db);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(assertOwned).toHaveBeenCalledOnce();
    expect(mocks.dispatch).toHaveBeenCalledWith(
      'session_reminder_1h',
      expect.objectContaining({ userId: 'c1' }),
    );
    expect(assertOwned.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.dispatch.mock.invocationCallOrder[0]!,
    );
  });
  it('stops dispatch when ownership was lost after selecting sessions', async () => {
    const { db } = leasedDatabase(vi.fn().mockRejectedValue(new Error('CRON_LEASE_LOST')));
    startReminderCron(db);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it('does not read or send when another instance owns the tick', async () => {
    const db = { select: vi.fn() };
    startReminderCron(db as unknown as Db);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.lease).toHaveBeenCalledWith('session-reminders', 60_000, expect.any(Function));
    expect(db.select).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it('cancels the initial delayed tick on shutdown', async () => {
    startReminderCron({} as Db);
    stopReminderCron();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.lease).not.toHaveBeenCalled();
  });
  it('runs only one scheduler when started twice', async () => {
    startReminderCron({} as Db);
    startReminderCron({} as Db);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.lease).toHaveBeenCalledOnce();
  });
  it('keeps scheduling after coordination fails without sending outside a lease', async () => {
    mocks.lease.mockRejectedValueOnce(new Error('REDIS_UNAVAILABLE')).mockResolvedValue(false);
    startReminderCron({} as Db);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.lease).toHaveBeenCalledTimes(2);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
});
