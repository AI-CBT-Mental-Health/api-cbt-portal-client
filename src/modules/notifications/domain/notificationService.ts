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
 * - Service-la 1 class, nhan DataSource.
 * - dispatch() tra ve { sent: {in_app, email, web_push}, skipped, errors }.
 * - KHONG throw khi channel fail → luu log + tiep tuc.
 * - Phase 10 (audit) them vao day neu can.
 */

import type { DataSource } from 'typeorm';
import { logger } from '../../../core/logger/logger.js';
import { NotificationPreference, NotificationLog, User } from '../../../database/entities/index.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { NOTIFICATION_MATRIX, type NotificationContext, type NotificationEvent, type NotificationChannel } from './eventMatrix.js';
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
  private readonly dataSource: DataSource;
  private readonly audit: AuditService;
  private readonly logRepo = Symbol(); // placeholder, init trong constructor

  constructor(dataSource: DataSource) {
    this.dataSource = dataSource;
    this.audit = new AuditService(dataSource);
  }

  private get repo() {
    return this.dataSource.getRepository(NotificationLog);
  }

  private get prefRepo() {
    return this.dataSource.getRepository(NotificationPreference);
  }

  private get userRepo() {
    return this.dataSource.getRepository(User);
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
    const user = await this.userRepo.findOne({ where: { id: ctx.userId } });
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
    const inQuietHours = this.isInQuietHours(prefs.quietHoursStart, prefs.quietHoursEnd, new Date());

    // ── Step 3: dispatch 3 channels (matrix ∩ user prefs ∩ quiet hours) ─
    const tasks: Array<Promise<void>> = [];

    if (matrix.inApp) {
      if (!prefs.inAppEnabled) {
        result.skipped.push('in_app');
      } else if (inQuietHours && !matrix.urgent) {
        result.skipped.push('in_app');
        this.writeLog(user.id, event, 'in_app', 'skipped', null, 'quiet_hours');
      } else {
        tasks.push(
          (async () => {
            const ok = await sendInApp(event, ctx);
            result.channels.in_app = { ok, error: ok ? null : 'socket_not_bound' };
            this.writeLog(user.id, event, 'in_app', ok ? 'sent' : 'failed', null, ok ? null : 'socket_not_bound');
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
            this.writeLog(user.id, event, 'web_push', r.ok ? 'sent' : 'failed', r.messageId, r.error);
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

  /**
   * Lay preferences: query DB, neu chua co → tao default (all enabled).
   */
  private async resolvePreferences(userId: string, emailFallback: string | null): Promise<InternalPrefs> {
    let pref = await this.prefRepo.findOne({ where: { userId } });
    if (!pref) {
      pref = this.prefRepo.create({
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
      });
      await this.prefRepo.save(pref);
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

  /**
   * Kiem tra gio hien tai co trong [start, end] hay khong.
   * Neu start > end (vd 22:00 -> 07:00 qua dem), split logic.
   * Tra ve false neu start/end null.
   */
  private isInQuietHours(start: string | null, end: string | null, now: Date): boolean {
    if (!start || !end) return false;
    const cur = now.getHours() * 60 + now.getMinutes();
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

  private writeLog(
    userId: string,
    event: NotificationEvent,
    channel: NotificationChannel,
    status: 'queued' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'skipped',
    providerId: string | null,
    errorMessage: string | null,
  ): void {
    void this.repo
      .save(
        this.repo.create({
          id: `nl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId,
          eventType: event,
          channel,
          status,
          providerId,
          errorMessage,
          sentAt: status === 'sent' ? new Date() : null,
        }),
      )
      .catch((err) => {
        logger.error({ err, userId, event, channel }, 'Failed to write NotificationLog');
      });
  }

  private async clearExpiredSubscription(userId: string): Promise<void> {
    try {
      const pref = await this.prefRepo.findOne({ where: { userId } });
      if (pref?.webPushSubscription) {
        pref.webPushSubscription = null;
        pref.webPushEnabled = false;
        await this.prefRepo.save(pref);
        logger.info({ userId }, 'Expired web-push subscription cleared');
      }
    } catch (err) {
      logger.error({ err, userId }, 'Failed to clear expired subscription');
    }
  }
}
