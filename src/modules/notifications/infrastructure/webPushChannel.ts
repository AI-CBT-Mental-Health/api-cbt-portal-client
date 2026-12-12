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
    connection_request_new: 'Yêu cầu kết nối mới',
    connection_accepted: 'Chấp nhận kết nối',
    connection_declined: 'Yêu cầu chưa được chấp nhận',
    session_proposed: 'Đề xuất lịch hẹn',
    session_confirmed: 'Buổi hẹn đã xác nhận',
    exercise_submitted: 'Thân chủ vừa nộp hoặc cập nhật bài tập',
    exercise_assigned: 'Bạn có bài tập mới',
    exercise_updated: 'Bài tập của bạn vừa được cập nhật',
    exercise_deleted: 'Bài tập của bạn đã được huỷ',
    exercise_due_soon: 'Bài tập sắp đến hạn nộp',
    exercise_revision_requested: 'Cần nộp lại bài tập',
    curriculum_invited: 'Lời mời tham gia chương trình điều trị',
    session_invited: 'Lời mời vào buổi trị liệu',
    curriculum_updated: 'Chương trình vừa được cập nhật',
    session_reminder_1h: 'Buổi hẹn trong 1 giờ',
    session_reminder_15m: 'Buổi hẹn trong 15 phút',
    chat_message_new: 'Tin nhắn mới',
    crisis_alert: 'Cảnh báo khủng hoảng',
    crypto_setup_required: 'Thiết lập mã hóa đầu cuối',
  };
  return map[event];
}

function getPushBody(event: NotificationEvent, ctx: NotificationContext): string {
  const d = ctx.data;
  const safe = (k: string): string => (d[k] != null ? String(d[k]) : '');
  switch (event) {
    case 'exercise_submitted':
      return `${safe('exerciseTitle')}: thân chủ vừa gửi bài làm. Mở để xem bản mới nhất.`;
    case 'exercise_assigned':
      return 'Tham vấn viên vừa giao bài tập. Mở ứng dụng để xem tài liệu và hướng dẫn.';
    case 'exercise_updated':
      return 'Tham vấn viên vừa cập nhật bài tập của bạn. Mở ứng dụng để xem nội dung và hạn nộp mới nhất.';
    case 'exercise_deleted':
      return 'Tham vấn viên vừa huỷ một bài tập của bạn. Bài nộp cũ (nếu có) vẫn được giữ trong lịch sử.';
    case 'exercise_due_soon':
      return 'Bạn có bài tập chưa nộp sẽ đến hạn trong 24 giờ tới.';
    case 'exercise_revision_requested':
      return `${safe('exerciseTitle')}: tham vấn viên yêu cầu bạn chỉnh sửa và nộp lại. ${safe('reason')}`.trim();
    case 'curriculum_invited':
      return 'Tham vấn viên mời bạn tham gia chương trình điều trị. Mở để xem lời mời.';
    case 'session_invited':
      return 'Tham vấn viên mời bạn vào phòng phiên. Mở để tham gia buổi trị liệu.';
    case 'curriculum_updated':
      return 'Nội dung hoặc học liệu chương trình của bạn vừa được cập nhật.';
    case 'session_cancelled':
      return 'Lịch hẹn của bạn đã bị hủy. Mở ứng dụng để xem chi tiết.';
    case 'enrollment_cancelled':
      return 'Mở ứng dụng để xem thông tin chương trình.';
    case 'connection_request_new':
      return `${safe('actorName')} vừa gửi yêu cầu kết nối.`;
    case 'connection_accepted':
      return `${safe('counselorName')} đã chấp nhận kết nối.`;
    case 'connection_declined':
      return `Yêu cầu đến ${safe('counselorName')} chưa được chấp nhận.`;
    case 'session_proposed':
      return `Buổi hẹn đề xuất lúc ${safe('proposedAt')}.`;
    case 'session_confirmed':
      return `Buổi hẹn đã xác nhận lúc ${safe('proposedAt')}.`;
    case 'session_reminder_1h':
      return `Buổi hẹn sẽ bắt đầu sau khoảng 1 giờ.`;
    case 'session_reminder_15m':
      return `Buổi hẹn sắp bắt đầu — vào phòng ngay!`;
    case 'chat_message_new':
      return `${safe('senderName')}: ${safe('preview')}`;
    case 'crisis_alert':
      return `Cảnh báo khủng hoảng từ ${safe('clientName')}. Xử lý ngay!`;
    case 'crypto_setup_required':
      return 'Thiết lập mã hóa đầu cuối để nhắn tin với thân chủ.';
    default: {
      // Guard exhaustive: `switch` tren khong duoc compiler bat buoc day du
      // (thieu `case` no im lang `return undefined` → push rong). Khi
      // `eventMatrix` them event moi, bien nay lai bat loi compile-time.
      const _exhaustive: never = event;
      throw new Error(`Unhandled notification event: ${_exhaustive}`);
    }
  }
}
