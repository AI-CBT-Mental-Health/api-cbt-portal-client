/**
 * @file notificationService — Dispatcher facade.
 *
 * Flow:
 * 1. Look up NotificationPreference cho user (default neu chua co row).
 * 2. Ap dung NOTIFICATION_MATRIX de quyet dinh channel nao can gui.
 * 3. Cross voi user prefs (e.g. user disabled email → skip email channel).
 * 4. Quiet hours check (24h format "HH:MM"). Urgent bypass.
 * 5. Gui qua 3 channel song song.
 * 6. Luu NotificationLog 1 row / channel / attempt.
 *
 * Phase 9 design (ADR-002 §3.4):
 * - Service-la 1 class, nhan `Db` (Drizzle).
 * - dispatch() tra ve { sent: {in_app, email, web_push}, skipped, errors }.
 * - KHONG throw khi channel fail → luu log + tiep tuc.
 * - Phase 10 (audit) them vao day neu can.
 */

import { and, eq, isNull } from 'drizzle-orm';
import { logger } from '../../../core/logger/logger.js';
import { type Db } from '../../../database/db.js';
import {
  notificationLogs,
  notificationPreferences,
  users,
} from '../../../database/drizzle/schema.js';
import { AuditService } from '../../audit/application/AuditService.js';
import {
  NOTIFICATION_MATRIX,
  type NotificationContext,
  type NotificationEvent,
  type NotificationChannel,
} from './eventMatrix.js';
import { sendInApp } from '../infrastructure/inAppChannel.js';
import { sendEmail } from '../infrastructure/emailChannel.js';
import { sendWebPush } from '../infrastructure/webPushChannel.js';

export interface DispatchResult {
  channels: Record<NotificationChannel, { ok: boolean; error: string | null }>;
  /** Channels skipped vi user prefs off hoac quiet hours. */
  skipped: NotificationChannel[];
}

interface InternalPrefs {
  emailEnabled: boolean;
  webPushEnabled: boolean;
  inAppEnabled: boolean;
  webPushSubscription: string | null;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  locale: string;
  email: string | null;
}

export class NotificationService {
  private readonly db: Db;
  private readonly audit: AuditService;

  constructor(db: Db) {
    this.db = db;
    this.audit = new AuditService(db);
  }

  /**
   * Dispatch 1 event toi user. Tra ve DispatchResult (channels ok/fail).
   *
   * Idempotent: cung 1 event + userId co the goi nhieu lan, moi lan ghi 1 log row.
   * Caller nen truyen `dedupeKey` o level application neu muon dedupe.
   */
  async dispatch(event: NotificationEvent, ctx: NotificationContext): Promise<DispatchResult> {
    const matrix = NOTIFICATION_MATRIX[event];

    // ── Step 1: resolve user + prefs ─────────────────────────────────────
    const user = await this.findUser(ctx.userId);
    if (!user) {
      logger.warn({ event, userId: ctx.userId }, 'Notification target user not found, skip');
      return {
        channels: {
          in_app: { ok: false, error: 'user_not_found' },
          email: { ok: false, error: 'user_not_found' },
          web_push: { ok: false, error: 'user_not_found' },
        },
        skipped: [],
      };
    }

    const prefs = await this.resolvePreferences(user.id, user.email);
    const result: DispatchResult = {
      channels: {
        in_app: { ok: false, error: null },
        email: { ok: false, error: null },
        web_push: { ok: false, error: null },
      },
      skipped: [],
    };

    // ── Step 2: quiet hours check (urgent bypass) ────────────────────────
    const inQuietHours = this.isInQuietHours(
      prefs.quietHoursStart,
      prefs.quietHoursEnd,
      new Date(),
    );

    // ── Step 3: dispatch 3 channels (matrix ∩ user prefs ∩ quiet hours) ─
    const tasks: Array<Promise<void>> = [];

    if (matrix.inApp) {
      if (!prefs.inAppEnabled) {
        result.skipped.push('in_app');
      } else {
        tasks.push(
          (async () => {
            const ok = await sendInApp(event, ctx);
            result.channels.in_app = { ok, error: ok ? null : 'socket_not_bound' };
            this.writeLog(
              user.id,
              event,
              'in_app',
              ok ? 'sent' : 'failed',
              null,
              ok ? null : 'socket_not_bound',
              ctx,
            );
          })(),
        );
      }
    }

    if (matrix.email) {
      if (!prefs.emailEnabled) {
        result.skipped.push('email');
      } else if (!prefs.email) {
        result.skipped.push('email');
        this.writeLog(user.id, event, 'email', 'skipped', null, 'no_email');
      } else if (inQuietHours && !matrix.urgent) {
        result.skipped.push('email');
        this.writeLog(user.id, event, 'email', 'skipped', null, 'quiet_hours');
      } else {
        tasks.push(
          (async () => {
            const r = await sendEmail(event, ctx, prefs.email!);
            result.channels.email = { ok: r.ok, error: r.error };
            this.writeLog(user.id, event, 'email', r.ok ? 'sent' : 'failed', r.messageId, r.error);
          })(),
        );
      }
    }

    if (matrix.webPush) {
      if (!prefs.webPushEnabled) {
        result.skipped.push('web_push');
      } else if (!prefs.webPushSubscription) {
        result.skipped.push('web_push');
        this.writeLog(user.id, event, 'web_push', 'skipped', null, 'no_subscription');
      } else if (inQuietHours && !matrix.urgent) {
        result.skipped.push('web_push');
        this.writeLog(user.id, event, 'web_push', 'skipped', null, 'quiet_hours');
      } else {
        tasks.push(
          (async () => {
            const r = await sendWebPush(event, ctx, prefs.webPushSubscription!);
            result.channels.web_push = { ok: r.ok, error: r.error };
            this.writeLog(
              user.id,
              event,
              'web_push',
              r.ok ? 'sent' : 'failed',
              r.messageId,
              r.error,
            );
            // 404/410 = subscription expired → clear
            if (r.subscriptionExpired) {
              await this.clearExpiredSubscription(user.id);
            }
          })(),
        );
      }
    }

    await Promise.allSettled(tasks);

    // ── Step 4: audit ─────────────────────────────────────────────────────
    await this.audit.record({
      actorId: ctx.actorId ?? null,
      action: 'notify',
      entity: 'notification_log',
      entityId: event,
      metadata: {
        targetUserId: user.id,
        event,
        channelsOk: Object.entries(result.channels)
          .filter(([_, v]) => v.ok)
          .map(([k]) => k),
        channelsFailed: Object.entries(result.channels)
          .filter(([_, v]) => !v.ok && v.error !== null)
          .map(([k]) => k),
        channelsSkipped: result.skipped,
      },
    });

    return result;
  }

  /** Tìm user (chỉ cần `id` + `email`). */
  private async findUser(userId: string): Promise<{ id: string; email: string | null } | null> {
    const rows = await this.db
      .select({ id: users.id, email: users.email })
      .top(1)
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    return rows[0] ?? null;
  }

  /**
   * Lay preferences: query DB, neu chua co → tao default (all enabled).
   */
  private async resolvePreferences(
    userId: string,
    emailFallback: string | null,
  ): Promise<InternalPrefs> {
    const pref = await this.findPreference(userId);
    if (!pref) {
      const now = new Date().toISOString();
      await this.db.insert(notificationPreferences).values({
        id: `np-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userId,
        emailEnabled: true,
        smsEnabled: true,
        webPushEnabled: true,
        inAppEnabled: true,
        phoneNumber: null,
        phoneVerifiedAt: null,
        quietHoursStart: null,
        quietHoursEnd: null,
        webPushSubscription: null,
        locale: 'vi',
        createdAt: now,
        updatedAt: now,
      });
      return {
        emailEnabled: true,
        webPushEnabled: true,
        inAppEnabled: true,
        webPushSubscription: null,
        quietHoursStart: null,
        quietHoursEnd: null,
        locale: 'vi',
        email: emailFallback,
      };
    }
    return {
      emailEnabled: pref.emailEnabled,
      webPushEnabled: pref.webPushEnabled,
      inAppEnabled: pref.inAppEnabled,
      webPushSubscription: pref.webPushSubscription,
      quietHoursStart: pref.quietHoursStart,
      quietHoursEnd: pref.quietHoursEnd,
      locale: pref.locale,
      email: emailFallback,
    };
  }

  private async findPreference(userId: string) {
    const rows = await this.db
      .select()
      .top(1)
      .from(notificationPreferences)
      .where(
        and(eq(notificationPreferences.userId, userId), isNull(notificationPreferences.deletedAt)),
      );
    return rows[0] ?? null;
  }

  /**
   * Kiem tra gio hien tai co trong [start, end] hay khong.
   * Neu start > end (vd 22:00 -> 07:00 qua dem), split logic.
   * Tra ve false neu start/end null.
   */
  private isInQuietHours(start: string | null, end: string | null, now: Date): boolean {
    if (!start || !end) return false;
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const cur =
      Number(parts.find((part) => part.type === 'hour')?.value) * 60 +
      Number(parts.find((part) => part.type === 'minute')?.value);
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    if (sh === undefined || sm === undefined || eh === undefined || em === undefined) return false;
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    if (startMin < endMin) {
      return cur >= startMin && cur < endMin;
    }
    // Qua dem: vd 22:00 -> 07:00
    return cur >= startMin || cur < endMin;
  }

  /**
   * Ghi 1 row `notification_logs`.
   *
   * Fire-and-forget (`void`) — lỗi ghi log KHÔNG được làm fail dispatch.
   * `sentAt` chỉ set khi status = 'sent' (giống hành vi TypeORM).
   */
  private writeLog(
    userId: string,
    event: NotificationEvent,
    channel: NotificationChannel,
    status: 'queued' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'skipped',
    providerId: string | null,
    errorMessage: string | null,
    context?: NotificationContext,
  ): void {
    const now = new Date().toISOString();
    void this.db
      .insert(notificationLogs)
      .values({
        id: `nl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userId,
        eventType: event,
        context: context
          ? JSON.stringify({ actionUrl: context.actionUrl, data: context.data })
          : null,
        channel,
        status,
        providerId,
        errorMessage,
        sentAt: status === 'sent' ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .execute()
      .catch((err) => {
        logger.error({ err, userId, event, channel }, 'Failed to write NotificationLog');
      });
  }

  private async clearExpiredSubscription(userId: string): Promise<void> {
    try {
      const pref = await this.findPreference(userId);
      if (pref?.webPushSubscription) {
        await this.db
          .update(notificationPreferences)
          .set({
            webPushSubscription: null,
            webPushEnabled: false,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(notificationPreferences.id, pref.id));
        logger.info({ userId }, 'Expired web-push subscription cleared');
      }
    } catch (err) {
      logger.error({ err, userId }, 'Failed to clear expired subscription');
    }
  }
}
