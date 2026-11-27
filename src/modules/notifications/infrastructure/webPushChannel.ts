/**
 * @file webPushChannel — Web Push via web-push lib (VAPID).
 *
 * Phase 9.2: VAPID keys da generate (npm run gen:vapid) va paste vao env.
 * PushSubscription tu browser FE se duoc luu vao NotificationPreference.webPushSubscription.
 *
 * Luu y: Subscription la 1:1 / device. Neu user dang nhap nhieu thiet bi,
 * can chuyen sang table rieng PushSubscription(deviceId, userId, sub).
 * MVP: 1 subscription / user, latest wins.
 */

import webpush, { type PushSubscription } from 'web-push';
import { env } from '../../../config/env.js';
import { logger } from '../../../core/logger/logger.js';
import { buildDeliveryUrl } from '../../uploads/infrastructure/cloudinaryClient.js';
import type { NotificationContext, NotificationEvent } from '../domain/eventMatrix.js';

let initialized = false;

/** Khoi tao VAPID. Idempotent. Skip neu placeholder. */
export function initWebPushChannel(): void {
  if (initialized) return;

  // Skip neu VAPID chua duoc config (placeholder) — cho phep dev start BE
  // ma khong can generate keys that. Production fail-fast qua env validation.
  if (
    env.VAPID_PUBLIC_KEY.includes('placeholder') ||
    env.VAPID_PRIVATE_KEY.includes('placeholder')
  ) {
    logger.warn('VAPID keys are not configured (placeholder); web-push channel skipped');
    return;
  }

  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  initialized = true;
  logger.info({ subject: env.VAPID_SUBJECT }, 'Web-push channel: VAPID configured');
}

export interface WebPushResult {
  ok: boolean;
  statusCode: number | null;
  messageId: string | null;
  error: string | null;
  /** Neu true, subscription het han → caller nen xoa khoi prefs. */
  subscriptionExpired: boolean;
}

/**
 * Gui 1 web-push toi subscription da luu. Tra ve result.
 *
 * `subscription` la JSON string tu NotificationPreference.webPushSubscription.
 */
export async function sendWebPush(
  event: NotificationEvent,
  ctx: NotificationContext,
  subscriptionJson: string,
): Promise<WebPushResult> {
  if (!initialized) initWebPushChannel();

  let subscription: PushSubscription;
  try {
    subscription = JSON.parse(subscriptionJson) as PushSubscription;
  } catch (_err) {
    return {
      ok: false,
      statusCode: null,
      messageId: null,
      error: 'Invalid subscription JSON',
      subscriptionExpired: true,
    };
  }

  const payload = JSON.stringify({
    title: getPushTitle(event),
    body: getPushBody(event, ctx),
    // Dùng Cloudinary URL nếu đã cấu hình; fallback về path tương đối
    // (Vite serve public/ ở dev, build copy vào dist/).
    icon: buildDeliveryUrl('branding/favicon', ['f_auto', 'w_192']) || '/favicon.svg',
    badge: buildDeliveryUrl('branding/favicon', ['f_auto', 'w_96']) || '/favicon.svg',
    data: {
      eventType: event,
      actionUrl: ctx.actionUrl ?? null,
      data: ctx.data,
    },
  });

  try {
    const result = await webpush.sendNotification(subscription, payload, {
      TTL: 60 * 60, // 1h
      urgency: getUrgency(event),
    });

    return {
      ok: true,
      statusCode: result.statusCode,
      messageId: result.headers['x-request-id'] ?? null,
      error: null,
      subscriptionExpired: false,
    };
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode ?? null;
    const message = err instanceof Error ? err.message : String(err);
    // 404 / 410 = subscription gone, FE nen unsubscribe.
    const expired = statusCode === 404 || statusCode === 410;
    logger.error({ err, event, statusCode, expired }, 'Web-push send failed');
    return { ok: false, statusCode, messageId: null, error: message, subscriptionExpired: expired };
  }
}

/** Urgency theo RFC 8030. 'normal' cho reminder, 'high' cho crisis. */
function getUrgency(event: NotificationEvent): 'normal' | 'high' {
  if (event === 'crisis_alert' || event === 'session_reminder_15m') return 'high';
  return 'normal';
}

function getPushTitle(event: NotificationEvent): string {
  const map: Record<NotificationEvent, string> = {
    enrollment_cancelled: 'Chương trình đã hủy',
    session_cancelled: 'Lịch hẹn đã hủy',
    connection_request_new: 'Yeu cau ket noi moi',
    connection_accepted: 'Chap nhan ket noi',
    connection_declined: 'Yeu cau chua duoc chap nhan',
    session_proposed: 'De xuat lich buoi hop',
    session_confirmed: 'Buoi hop da xac nhan',
    session_reminder_1h: 'Buoi hop trong 1 gio',
    session_reminder_15m: 'Buoi hop trong 15 phut',
    chat_message_new: 'Tin nhan moi',
    crisis_alert: 'Canh bao khu hoang',
    crypto_setup_required: 'Thiet lap E2E encryption',
  };
  return map[event];
}

function getPushBody(event: NotificationEvent, ctx: NotificationContext): string {
  const d = ctx.data;
  const safe = (k: string): string => (d[k] != null ? String(d[k]) : '');
  switch (event) {
    case 'session_cancelled':
      return 'Lịch hẹn của bạn đã bị hủy. Mở ứng dụng để xem chi tiết.';
    case 'enrollment_cancelled':
      return 'Mở ứng dụng để xem thông tin chương trình.';
    case 'connection_request_new':
      return `${safe('actorName')} vua gui yeu cau ket noi.`;
    case 'connection_accepted':
      return `${safe('counselorName')} da chap nhan ket noi.`;
    case 'connection_declined':
      return `Yeu cau den ${safe('counselorName')} chua duoc chap nhan.`;
    case 'session_proposed':
      return `Buoi hop de xuat luc ${safe('proposedAt')}.`;
    case 'session_confirmed':
      return `Buoi hop da xac nhan luc ${safe('proposedAt')}.`;
    case 'session_reminder_1h':
      return `Buoi hop se bat dau sau khoang 1 gio.`;
    case 'session_reminder_15m':
      return `Buoi hop sap bat dau - vao phong ngay!`;
    case 'chat_message_new':
      return `${safe('senderName')}: ${safe('preview')}`;
    case 'crisis_alert':
      return `Canh bao khu hoang tu ${safe('clientName')}. Xu ly ngay!`;
    case 'crypto_setup_required':
      return 'Thiet lap E2E de chat voi benh nhan.';
  }
}
