/**
 * Regression: moi event trong `NOTIFICATION_EVENTS` phai co push title + body.
 *
 * Loi cu: `getPushTitle` dung `Record<NotificationEvent, string>` nen compiler
 * bat buoc day du — nhung khi `eventMatrix` them `exercise_updated` /
 * `exercise_deleted`, TS bat loi "missing properties" (TS2739) vi bang
 * `Record` chua them 2 key do.
 *
 * `getPushBody` la `switch` nen compiler KHONG bat buoc exhaustive — neu
 * thieu `case`, no im lang `return undefined` (TS2366) va push di ra payload
 * rong. Test nay chan ca 2 loi bang cach assert payload thuc te.
 *
 * Khong export `getPushTitle`/`getPushBody` (private cua module) — test
 * thong qua public `sendWebPush` va doc payload da gui ra.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_EVENTS } from '../../src/modules/notifications/domain/eventMatrix.js';

const sendNotification = vi.fn();

vi.mock('web-push', () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: (...args: unknown[]) => sendNotification(...args),
  },
}));

// Import sau `vi.mock` de mock web-push co hieu luc.
const { sendWebPush } = await import('../../src/modules/notifications/infrastructure/webPushChannel.js');

interface PushPayload {
  title: string;
  body: string;
  data: { eventType: string; actionUrl: string | null; data: Record<string, unknown> };
}

function capturedPayload(): PushPayload {
  expect(sendNotification).toHaveBeenCalled();
  const [, payload] = sendNotification.mock.calls[0] as [unknown, string];
  return JSON.parse(payload) as PushPayload;
}

const SUBSCRIPTION = JSON.stringify({
  endpoint: 'https://push.example.test/subscription/abc',
  keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
});

describe('web push payload coverage', () => {
  beforeEach(() => {
    sendNotification.mockReset();
    sendNotification.mockResolvedValue({
      statusCode: 201,
      headers: { 'x-request-id': 'req-1' },
    });
  });

  it.each(NOTIFICATION_EVENTS)('renders a title and body for %s', async (event) => {
    const result = await sendWebPush(event, { userId: 'client-1', data: {} }, SUBSCRIPTION);

    expect(result.ok).toBe(true);

    const payload = capturedPayload();
    expect(payload.title.trim().length).toBeGreaterThan(0);
    expect(payload.body.trim().length).toBeGreaterThan(0);
    expect(payload.data.eventType).toBe(event);
  });

  it('titles the exercise update and delete pushes', async () => {
    await sendWebPush('exercise_updated', { userId: 'client-1', data: {} }, SUBSCRIPTION);
    const updated = capturedPayload();
    expect(updated.title).toContain('cập nhật');

    sendNotification.mockClear();

    await sendWebPush('exercise_deleted', { userId: 'client-1', data: {} }, SUBSCRIPTION);
    const deleted = capturedPayload();
    expect(deleted.title).toContain('huỷ');
  });

  it('keeps the crisis and 15-minute reminder pushes urgent', async () => {
    await sendWebPush('crisis_alert', { userId: 'client-1', data: {} }, SUBSCRIPTION);
    expect(sendNotification.mock.calls[0]?.[2]).toMatchObject({ urgency: 'high' });

    sendNotification.mockClear();

    await sendWebPush('session_reminder_15m', { userId: 'client-1', data: {} }, SUBSCRIPTION);
    expect(sendNotification.mock.calls[0]?.[2]).toMatchObject({ urgency: 'high' });
  });
});
