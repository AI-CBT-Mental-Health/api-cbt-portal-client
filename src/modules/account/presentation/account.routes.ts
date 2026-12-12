/**
 * @file account.routes — Right-to-delete API (Điều 11 ND 13/2023).
 *
 * Endpoints:
 * - POST /account/request-deletion  → tao request, tra confirmToken (gui qua email).
 * - POST /account/confirm-deletion  → user click link confirm.
 * - POST /account/cancel-deletion   → huy trong 7 ngay cooling-off.
 * - GET  /account/deletion-status   → trang thai hien tai.
 *
 * Tat ca can auth (CSRF + requireAuth).
 */
import { Router } from 'express';
import { identityDates, saveIdentity, uniqueCodeSchema } from '../domain/identityService.js';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { type Db } from '../../../database/db.js';
import { DeletionService } from '../domain/deletionService.js';
import { and, eq, isNull } from 'drizzle-orm';
import { clientProfiles, users } from '../../../database/drizzle/schema.js';
import { generalLimiter } from '../../../core/http/rateLimit.js';
import { EscrowDisclosureService } from '../../crypto/application/escrowDisclosureService.js';

const requestSchema = z.object({
  reason: z.string().max(1000).optional(),
});

const confirmSchema = z.object({
  confirmToken: z.string().min(64).max(128),
});

const profilePatchSchema = z
  .object({
    fullName: z.string().trim().min(2).max(255).optional(),
    /** Biệt danh có thể trùng; đổi sau 7 ngày. @id duy nhất; đổi sau 14 ngày. */
    uniqueCode: uniqueCodeSchema.optional(),
    nickname: z
      .string()
      .trim()
      .min(2, 'Biệt danh tối thiểu 2 ký tự')
      .max(100, 'Biệt danh tối đa 100 ký tự')
      .optional(),
    phone: z.string().trim().max(20).nullable().optional(),
    age: z.number().int().min(1).max(120).nullable().optional(),
    gender: z.string().trim().max(20).nullable().optional(),
    occupation: z.string().trim().max(255).nullable().optional(),
    /**
     * Avatar: URL ảnh (Cloudinary) hoặc spec nhân vật hoạt hình do FE sinh
     * (`dicebear:<style>:<seed>:<bg>`). Cột `users.avatar` là `nvarchar(500)`.
     */
    avatar: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

export function createAccountRouter(db: Db): Router {
  const router = Router();
  const service = new DeletionService(db);
  const escrowDisclosure = new EscrowDisclosureService(db);

  router.post(
    '/identity',
    requireAuth,
    generalLimiter,
    validate({
      body: z.object({
        nickname: z.string().trim().min(2).max(100),
        uniqueCode: uniqueCodeSchema,
      }),
    }),
    asyncHandler(async (req, res) => {
      const { nickname, uniqueCode } = req.body as { nickname: string; uniqueCode: string };
      const identity = await saveIdentity(db, req.user!.id, { nickname, uniqueCode }, true);
      res.json({ saved: true, identity });
    }),
  );

  router.get(
    '/profile',
    requireAuth,
    generalLimiter,
    asyncHandler(async (req, res) => {
      const userRows = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          nickname: users.nickname,
          uniqueCode: users.uniqueCode,
          identityConfirmedAt: users.identityConfirmedAt,
          nicknameChangedAt: users.nicknameChangedAt,
          uniqueCodeChangedAt: users.uniqueCodeChangedAt,
          phone: users.phone,
          avatar: users.avatar,
          role: users.role,
        })
        .top(1)
        .from(users)
        .where(and(eq(users.id, req.user!.id), isNull(users.deletedAt)));
      const user = userRows[0];
      if (!user) return res.status(404).json({ error: 'user_not_found' });

      let clientProfile = null;
      if (user.role === 'client') {
        const rows = await db
          .select({
            age: clientProfiles.age,
            gender: clientProfiles.gender,
            occupation: clientProfiles.occupation,
          })
          .top(1)
          .from(clientProfiles)
          .where(and(eq(clientProfiles.userId, user.id), isNull(clientProfiles.deletedAt)));
        clientProfile = rows[0] ?? null;
      }
      res.json({
        profile: { ...user, ...(user ? identityDates(user) : {}), ...(clientProfile ?? {}) },
      });
    }),
  );

  router.patch(
    '/profile',
    requireAuth,
    generalLimiter,
    validate({ body: profilePatchSchema }),
    asyncHandler(async (req, res) => {
      const patch = req.body as z.infer<typeof profilePatchSchema>;
      const userId = req.user!.id;
      if (patch.nickname !== undefined || patch.uniqueCode !== undefined)
        await saveIdentity(db, userId, { nickname: patch.nickname, uniqueCode: patch.uniqueCode });
      const userPatch = Object.fromEntries(
        Object.entries({
          fullName: patch.fullName,
          phone: patch.phone,
          avatar: patch.avatar,
        }).filter(([, value]) => value !== undefined),
      );
      if (Object.keys(userPatch).length > 0) {
        await db
          .update(users)
          .set({ ...userPatch, updatedAt: new Date().toISOString() })
          .where(and(eq(users.id, userId), isNull(users.deletedAt)));
      }
      const clientPatch = Object.fromEntries(
        Object.entries({
          age: patch.age,
          gender: patch.gender,
          occupation: patch.occupation,
        }).filter(([, value]) => value !== undefined),
      );
      if (Object.keys(clientPatch).length > 0 && req.user!.role === 'client') {
        const rows = await db
          .select({ id: clientProfiles.id })
          .top(1)
          .from(clientProfiles)
          .where(and(eq(clientProfiles.userId, userId), isNull(clientProfiles.deletedAt)));
        if (rows[0]) {
          await db
            .update(clientProfiles)
            .set({ ...clientPatch, updatedAt: new Date().toISOString() })
            .where(eq(clientProfiles.id, rows[0].id));
        }
      }
      const userRows = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          nickname: users.nickname,
          uniqueCode: users.uniqueCode,
          identityConfirmedAt: users.identityConfirmedAt,
          nicknameChangedAt: users.nicknameChangedAt,
          uniqueCodeChangedAt: users.uniqueCodeChangedAt,
          phone: users.phone,
          avatar: users.avatar,
          role: users.role,
        })
        .top(1)
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)));
      const user = userRows[0];
      let clientProfile = null;
      if (user?.role === 'client') {
        const rows = await db
          .select({
            age: clientProfiles.age,
            gender: clientProfiles.gender,
            occupation: clientProfiles.occupation,
          })
          .top(1)
          .from(clientProfiles)
          .where(and(eq(clientProfiles.userId, userId), isNull(clientProfiles.deletedAt)));
        clientProfile = rows[0] ?? null;
      }
      res.json({
        profile: { ...user, ...(user ? identityDates(user) : {}), ...(clientProfile ?? {}) },
      });
    }),
  );

  // GET /escrow-disclosure
  // Trạng thái chấp nhận công bố giám sát (escrow) của chính người gọi.
  router.get(
    '/escrow-disclosure',
    requireAuth,
    asyncHandler(async (req, res) => {
      const state = await escrowDisclosure.getState(req.user!.id);
      res.json(state);
    }),
  );

  // POST /escrow-disclosure
  // Ghi nhận user chấp nhận công bố giám sát trước lần chat mã hoá đầu-cuối
  // đầu tiên. Idempotent — chấp nhận 1 lần là đủ, không hỏi lại.
  router.post(
    '/escrow-disclosure',
    requireAuth,
    asyncHandler(async (req, res) => {
      const state = await escrowDisclosure.accept(req.user!.id);
      res.json(state);
    }),
  );

  // POST /request-deletion
  router.post(
    '/request-deletion',
    requireAuth,
    validate({ body: requestSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof requestSchema>;
      const result = await service.requestDeletion(req.user!.id, body.reason ?? null, {
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
      });
      // Tra confirmToken de FE hien thi (trong dev) hoac de debug.
      // Production nen gui qua email va KHONG tra trong response.
      res.status(201).json({
        requestId: result.requestId,
        // Tu Phase 11: gui qua email, khong tra trong response.
        confirmToken: result.confirmToken,
        message: 'Yêu cầu xóa đã được tạo. Vui lòng kiểm tra email để xác nhận (trong 7 ngày).',
      });
    }),
  );

  // POST /confirm-deletion
  router.post(
    '/confirm-deletion',
    requireAuth,
    validate({ body: confirmSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof confirmSchema>;
      const result = await service.confirmDeletion(body.confirmToken, {
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
      });
      res.json({
        userId: result.userId,
        scheduledDeletionAt: result.scheduledDeletionAt.toISOString(),
        message: `Tài khoản sẽ được xóa vào ${result.scheduledDeletionAt.toISOString()}. Bạn có thể hủy trong 7 ngày.`,
      });
    }),
  );

  // POST /cancel-deletion
  router.post(
    '/cancel-deletion',
    requireAuth,
    asyncHandler(async (req, res) => {
      await service.cancelDeletion(req.user!.id, {
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
      });
      res.json({ message: 'Đã hủy yêu cầu xóa tài khoản.' });
    }),
  );

  // GET /deletion-status
  router.get(
    '/deletion-status',
    requireAuth,
    asyncHandler(async (req, res) => {
      const status = await service.getStatus(req.user!.id);
      res.json(status);
    }),
  );

  return router;
}
