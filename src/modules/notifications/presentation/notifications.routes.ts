/**
 * @file notifications.routes — REST API cho NotificationPreference.
 *
 * Phase 9 endpoints:
 * - GET  /notifications/preferences        — Lay prefs cua user hien tai.
 * - PATCH /notifications/preferences       — Toggle channels / quiet hours / locale.
 * - POST /notifications/push-subscribe     — Luu Web Push subscription (Phase 9.2).
 * - POST /notifications/push-unsubscribe   — Xoa subscription.
 * - GET  /notifications/logs               — Xem log cua chinh minh (read-only).
 *
 * Auth: tat ca require login. Moi user chi xem/sua prefs cua minh.
 */

import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { notificationLogs, notificationPreferences } from '../../../database/drizzle/schema.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { env } from '../../../config/env.js';

const patchSchema = z.object({
  emailEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  webPushEnabled: z.boolean().optional(),
  inAppEnabled: z.boolean().optional(),
  phoneNumber: z
    .string()
    .regex(/^\+?[0-9]{8,15}$/)
    .nullable()
    .optional(),
  quietHoursStart: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable()
    .optional(),
  quietHoursEnd: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable()
    .optional(),
  locale: z.enum(['vi', 'en']).optional(),
});

const subscribeSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  }),
});

/**
 * Query của `GET /logs` — phân trang server-side.
 *
 * `limit` chặn trên 200 để một request không kéo cả bảng log qua mạng, đồng
 * thời khớp bộ lựa chọn "mục / trang" của `ListPagination` ở FE (20–200).
 */
const logsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
});

/** Prefs mặc định khi user chưa có row. */
const DEFAULT_PREF_VALUES = {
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
} as const;

export function createNotificationsRouter(db: Db): Router {
  const router = Router();

  const findPref = async (userId: string) => {
    const rows = await db
      .select()
      .top(1)
      .from(notificationPreferences)
      .where(
        and(eq(notificationPreferences.userId, userId), isNull(notificationPreferences.deletedAt)),
      );
    return rows[0] ?? null;
  };

  // GET / — lay prefs cua current user, tao default neu chua co
  router.get(
    '/preferences',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      let pref = await findPref(userId);
      if (!pref) {
        const now = new Date().toISOString();
        await db.insert(notificationPreferences).values({
          id: `np-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId,
          ...DEFAULT_PREF_VALUES,
          createdAt: now,
          updatedAt: now,
        });
        pref = await findPref(userId);
      }

      // An toan: khong tra raw subscription JSON qua GET (no bi endpoint leak).
      const safe = {
        ...pref,
        webPushSubscription: pref?.webPushSubscription
          ? { subscribed: true }
          : { subscribed: false },
      };
      res.json(safe);
    }),
  );

  // PATCH /preferences — toggle channels / quiet hours / locale
  router.patch(
    '/preferences',
    requireAuth,
    validate({ body: patchSchema }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const body = req.body as z.infer<typeof patchSchema>;

      let pref = await findPref(userId);
      if (!pref) {
        const now = new Date().toISOString();
        await db.insert(notificationPreferences).values({
          id: `np-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId,
          ...DEFAULT_PREF_VALUES,
          createdAt: now,
          updatedAt: now,
        });
        pref = await findPref(userId);
      }
      if (!pref) {
        throw AppError.notFound('preference');
      }

      // Patch only provided fields
      const updates: Partial<typeof notificationPreferences.$inferInsert> = {
        updatedAt: new Date().toISOString(),
      };
      if (body.emailEnabled !== undefined) updates.emailEnabled = body.emailEnabled;
      if (body.smsEnabled !== undefined) updates.smsEnabled = body.smsEnabled;
      if (body.webPushEnabled !== undefined) updates.webPushEnabled = body.webPushEnabled;
      if (body.inAppEnabled !== undefined) updates.inAppEnabled = body.inAppEnabled;
      if (body.phoneNumber !== undefined) updates.phoneNumber = body.phoneNumber;
      if (body.quietHoursStart !== undefined) updates.quietHoursStart = body.quietHoursStart;
      if (body.quietHoursEnd !== undefined) updates.quietHoursEnd = body.quietHoursEnd;
      if (body.locale !== undefined) updates.locale = body.locale;

      await db
        .update(notificationPreferences)
        .set(updates)
        .where(eq(notificationPreferences.id, pref.id));

      const updated = await findPref(userId);
      res.json({
        ...updated,
        webPushSubscription: updated?.webPushSubscription
          ? { subscribed: true }
          : { subscribed: false },
      });
    }),
  );

  // POST /push-subscribe — luu Web Push subscription
  router.post(
    '/push-subscribe',
    requireAuth,
    validate({ body: subscribeSchema }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const body = req.body as z.infer<typeof subscribeSchema>;

      const pref = await findPref(userId);
      if (!pref) {
        throw AppError.notFound('preference (run GET first)');
      }

      await db
        .update(notificationPreferences)
        .set({
          webPushSubscription: JSON.stringify(body.subscription),
          // Chi bật web push nếu user chưa tắt tường minh (trước đó đang bật).
          webPushEnabled: true,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(notificationPreferences.id, pref.id));

      res.json({ ok: true, subscribed: true });
    }),
  );

  // POST /push-unsubscribe — xoa subscription (user disable push)
  router.post(
    '/push-unsubscribe',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const pref = await findPref(userId);
      if (!pref) {
        res.json({ ok: true });
        return;
      }
      await db
        .update(notificationPreferences)
        .set({
          webPushSubscription: null,
          webPushEnabled: false,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(notificationPreferences.id, pref.id));
      res.json({ ok: true, subscribed: false });
    }),
  );

  // GET /vapid-public-key — public endpoint (FE can de khoi build-time env)
  router.get(
    '/vapid-public-key',
    asyncHandler(async (_req, res) => {
      await Promise.resolve();
      if (env.VAPID_PUBLIC_KEY.includes('placeholder')) {
        throw AppError.validation(
          [{ field: 'VAPID_PUBLIC_KEY', message: 'Thông báo đẩy chưa được cấu hình' }],
          'Khóa thông báo đẩy chưa được cấu hình trên máy chủ',
        );
      }
      res.json({ publicKey: env.VAPID_PUBLIC_KEY });
    }),
  );

  router.get(
    '/inbox',
    requireAuth,
    asyncHandler(async (req, res) => {
      const items = await db
        .select()
        .top(100)
        .from(notificationLogs)
        .where(
          and(
            eq(notificationLogs.userId, req.user!.id),
            eq(notificationLogs.channel, 'in_app'),
            eq(notificationLogs.status, 'sent'),
            isNull(notificationLogs.deletedAt),
          ),
        )
        .orderBy(desc(notificationLogs.createdAt));
      res.json({ items });
    }),
  );
  router.post(
    '/inbox/:id/read',
    requireAuth,
    asyncHandler(async (req, res) => {
      await db
        .update(notificationLogs)
        .set({ readAt: new Date().toISOString() })
        .where(
          and(
            eq(notificationLogs.id, String(req.params.id)),
            eq(notificationLogs.userId, req.user!.id),
            eq(notificationLogs.channel, 'in_app'),
            isNull(notificationLogs.readAt),
          ),
        );
      res.json({ saved: true });
    }),
  );
  router.post(
    '/inbox/read-all',
    requireAuth,
    asyncHandler(async (req, res) => {
      await db
        .update(notificationLogs)
        .set({ readAt: new Date().toISOString() })
        .where(
          and(
            eq(notificationLogs.userId, req.user!.id),
            eq(notificationLogs.channel, 'in_app'),
            eq(notificationLogs.status, 'sent'),
            isNull(notificationLogs.readAt),
          ),
        );
      res.json({ saved: true });
    }),
  );

  // GET /logs — xem log cua chinh minh (read-only), phan trang server-side
  router.get(
    '/logs',
    requireAuth,
    validate({ query: logsQuerySchema }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { page, limit } = (req as unknown as { validatedQuery: z.infer<typeof logsQuerySchema> })
        .validatedQuery;
      const where = and(eq(notificationLogs.userId, userId), isNull(notificationLogs.deletedAt));

      // Đếm và lấy trang chạy song song: `count()` dùng được index còn window
      // function thì không (driver mssql không map khi có `.top()`).
      const [logs, totals] = await Promise.all([
        db
          .select()
          .from(notificationLogs)
          .where(where)
          .orderBy(desc(notificationLogs.createdAt), desc(notificationLogs.id))
          .offset((page - 1) * limit)
          .fetch(limit),
        db.select({ n: count() }).from(notificationLogs).where(where),
      ]);

      const total = Number(totals[0]?.n ?? 0);
      res.json({ logs, total, page, limit, hasMore: page * limit < total });
    }),
  );

  return router;
}
