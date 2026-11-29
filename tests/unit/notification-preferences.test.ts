import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/database/db.js';
import { NotificationService } from '../../src/modules/notifications/domain/notificationService.js';
import { sendInApp } from '../../src/modules/notifications/infrastructure/inAppChannel.js';
import { sendEmail } from '../../src/modules/notifications/infrastructure/emailChannel.js';
import { sendWebPush } from '../../src/modules/notifications/infrastructure/webPushChannel.js';

vi.mock('../../src/modules/audit/application/AuditService.js', () => ({
  AuditService: class {
    record = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock('../../src/modules/notifications/infrastructure/inAppChannel.js', () => ({
  sendInApp: vi.fn().mockResolvedValue(true),
}));
vi.mock('../../src/modules/notifications/infrastructure/emailChannel.js', () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true, error: null }),
}));
vi.mock('../../src/modules/notifications/infrastructure/webPushChannel.js', () => ({
  sendWebPush: vi.fn().mockResolvedValue({ ok: true, error: null }),
}));

describe('notification quiet hours', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function setup() {
    const preference = {
      emailEnabled: true,
      inAppEnabled: true,
      webPushEnabled: true,
      webPushSubscription: '{}',
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      locale: 'vi',
    };
    const where = vi
      .fn()
      .mockResolvedValue([{ id: 'client', email: 'client@example.test', ...preference }]);
    const query = { top: () => query, from: () => query, where };
    const execute = vi.fn().mockResolvedValue(undefined);
    const db = {
      select: () => query,
      insert: () => ({ values: () => ({ execute }) }),
    } as unknown as Db;
    return new NotificationService(db);
  }

  it('keeps learning notifications in the inbox during Vietnamese quiet hours', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T16:00:00Z'));
    const result = await setup().dispatch('exercise_assigned', { userId: 'client', data: {} });
    expect(sendInApp).toHaveBeenCalledOnce();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendWebPush).not.toHaveBeenCalled();
    expect(result.skipped).toEqual(['email', 'web_push']);
  });

  it('sends all enabled channels outside Vietnamese quiet hours', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T08:00:00Z'));
    await setup().dispatch('exercise_assigned', { userId: 'client', data: {} });
    expect(sendInApp).toHaveBeenCalledOnce();
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendWebPush).toHaveBeenCalledOnce();
  });

  it('delivers the urgent 15-minute reminder during quiet hours', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T16:00:00Z'));
    await setup().dispatch('session_reminder_15m', { userId: 'client', data: {} });
    expect(sendInApp).toHaveBeenCalledOnce();
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendWebPush).toHaveBeenCalledOnce();
  });
});
