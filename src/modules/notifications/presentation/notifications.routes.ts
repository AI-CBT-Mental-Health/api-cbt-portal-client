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
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { NotificationLog, NotificationPreference } from '../../../database/entities/index.js';
import { env } from '../../../config/env.js';

const patchSchema = z.object({
  emailEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  webPushEnabled: z.boolean().optional(),
  inAppEnabled: z.boolean().optional(),
  phoneNumber: z.string().regex(/^\+?[0-9]{8,15}$/).nullable().optional(),
  quietHoursStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  quietHoursEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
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

export function createNotificationsRouter(dataSource: DataSource): Router {
  const router = Router();
  const prefRepo = dataSource.getRepository(NotificationPreference);
  const logRepo = dataSource.getRepository(NotificationLog);

  // GET / — lay prefs cua current user, tao default neu chua co
  router.get(
    '/preferences',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      let pref = await prefRepo.findOne({ where: { userId } });
      if (!pref) {
        pref = prefRepo.create({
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
        await prefRepo.save(pref);
      }

      // An toan: khong tra raw subscription JSON qua GET (no bi endpoint leak).
      const safe = {
        ...pref,
        webPushSubscription: pref.webPushSubscription ? { subscribed: true } : { subscribed: false },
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

      let pref = await prefRepo.findOne({ where: { userId } });
      if (!pref) {
        pref = prefRepo.create({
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
      }

      // Patch only provided fields
      if (body.emailEnabled !== undefined) pref.emailEnabled = body.emailEnabled;
      if (body.smsEnabled !== undefined) pref.smsEnabled = body.smsEnabled;
      if (body.webPushEnabled !== undefined) pref.webPushEnabled = body.webPushEnabled;
      if (body.inAppEnabled !== undefined) pref.inAppEnabled = body.inAppEnabled;
      if (body.phoneNumber !== undefined) pref.phoneNumber = body.phoneNumber;
      if (body.quietHoursStart !== undefined) pref.quietHoursStart = body.quietHoursStart;
      if (body.quietHoursEnd !== undefined) pref.quietHoursEnd = body.quietHoursEnd;
      if (body.locale !== undefined) pref.locale = body.locale;

      await prefRepo.save(pref);
      res.json({
        ...pref,
        webPushSubscription: pref.webPushSubscription ? { subscribed: true } : { subscribed: false },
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

      const pref = await prefRepo.findOne({ where: { userId } });
      if (!pref) {
        throw AppError.notFound('preference (run GET first)');
      }

      pref.webPushSubscription = JSON.stringify(body.subscription);
      if (!pref.webPushEnabled) pref.webPushEnabled = true;
      await prefRepo.save(pref);

      res.json({ ok: true, subscribed: true });
    }),
  );

  // POST /push-unsubscribe — xoa subscription (user disable push)
  router.post(
    '/push-unsubscribe',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const pref = await prefRepo.findOne({ where: { userId } });
      if (!pref) {
        res.json({ ok: true });
        return;
      }
      pref.webPushSubscription = null;
      pref.webPushEnabled = false;
      await prefRepo.save(pref);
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
          [{ field: 'VAPID_PUBLIC_KEY', message: 'VAPID chua duoc configure' }],
          'VAPID_PUBLIC_KEY chua duoc cau hinh tren server',
        );
      }
      res.json({ publicKey: env.VAPID_PUBLIC_KEY });
    }),
  );

  // GET /logs — xem log cua chinh minh (read-only, 30 ngay gan nhat)
  router.get(
    '/logs',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const logs = await logRepo.find({
        where: { userId },
        order: { createdAt: 'DESC' },
        take: 100,
      });
      res.json({ logs });
    }),
  );

  return router;
}
