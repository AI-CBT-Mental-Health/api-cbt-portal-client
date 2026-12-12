/**
 * @file eventMatrix — Define event types va channel selection matrix.
 *
 * ADR-002 §2 Q4 (Phase 9):
 * - 12 event types tu plan goc.
 * - 3 channels: in_app (qua WS broadcast) + email (nodemailer) + web_push (web-push lib).
 * - SMS bo qua o MVP.
 * - `urgent` flag bypass quiet hours (crisis_alert, session_reminder_15m).
 *
 * Matrix 1 event -> 0..3 channels. Neu user disable 1 channel, dispatcher skip.
 */

export const NOTIFICATION_EVENTS = [
  'curriculum_invited',
  'session_invited',
  'exercise_submitted',
  'exercise_assigned',
  'exercise_updated',
  'exercise_deleted',
  'exercise_due_soon',
  'exercise_revision_requested',
  'curriculum_updated',
  'connection_request_new',
  'connection_accepted',
  'connection_declined',
  'session_proposed',
  'session_confirmed',
  'session_cancelled',
  'session_reminder_1h',
  'session_reminder_15m',
  'chat_message_new',
  'crisis_alert',
  'crypto_setup_required',
  'enrollment_cancelled',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

/** Mot channel bat buoc tat ca user. Neu prefs.inAppEnabled=false, van force on. */
export const CHANNELS = ['in_app', 'email', 'web_push'] as const;
export type NotificationChannel = (typeof CHANNELS)[number];

interface ChannelSelection {
  inApp: boolean;
  email: boolean;
  webPush: boolean;
  /** Neu true, bypass quiet hours (crisis, session reminder 15m). */
  urgent: boolean;
}

/**
 * Matrix event × channels. Tu PLAN-002 §2 Q4 (updated, khong co SMS).
 */
export const NOTIFICATION_MATRIX: Record<NotificationEvent, ChannelSelection> = {
  curriculum_invited: { inApp: true, email: true, webPush: true, urgent: false },
  session_invited: { inApp: true, email: true, webPush: true, urgent: true },
  exercise_submitted: { inApp: true, email: true, webPush: true, urgent: false },
  exercise_assigned: { inApp: true, email: true, webPush: true, urgent: false },
  exercise_updated: { inApp: true, email: true, webPush: true, urgent: false },
  exercise_deleted: { inApp: true, email: true, webPush: true, urgent: false },
  exercise_due_soon: { inApp: true, email: true, webPush: true, urgent: false },
  exercise_revision_requested: { inApp: true, email: true, webPush: true, urgent: false },
  curriculum_updated: { inApp: true, email: true, webPush: true, urgent: false },
  enrollment_cancelled: { inApp: true, email: false, webPush: false, urgent: false },
  connection_request_new: { inApp: true, email: true, webPush: true, urgent: false },
  connection_accepted: { inApp: true, email: true, webPush: true, urgent: false },
  connection_declined: { inApp: true, email: true, webPush: false, urgent: false },
  session_proposed: { inApp: true, email: true, webPush: true, urgent: false },
  session_cancelled: { inApp: true, email: true, webPush: true, urgent: true },
  session_confirmed: { inApp: true, email: true, webPush: true, urgent: false },
  session_reminder_1h: { inApp: true, email: false, webPush: true, urgent: false },
  session_reminder_15m: { inApp: true, email: true, webPush: true, urgent: true }, // urgent
  chat_message_new: { inApp: true, email: false, webPush: true, urgent: false },
  crisis_alert: { inApp: true, email: true, webPush: true, urgent: true }, // urgent
  crypto_setup_required: { inApp: true, email: true, webPush: false, urgent: false },
};

/**
 * Dispatch context — data truyen vao dispatcher.
 * Field nao thuoc template se duoc email/inApp render.
 */
export interface NotificationContext {
  userId: string;
  /** Nguoi gui (vd counselor trong connection_accepted). Optional. */
  actorId?: string | null;
  /** I18n: 'vi' (default) | 'en'. */
  locale?: 'vi' | 'en';
  /** Action URL (vd "https://app/therapist/chat/<threadId>"). */
  actionUrl?: string;
  /** Free-form data cho template (vd { threadId, counselorName, alias }). */
  data: Record<string, string | number | boolean | null | undefined>;
}
