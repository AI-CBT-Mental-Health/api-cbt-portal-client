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
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { DeletionService } from '../domain/deletionService.js';

const requestSchema = z.object({
  reason: z.string().max(1000).optional(),
});

const confirmSchema = z.object({
  confirmToken: z.string().min(64).max(128),
});

export function createAccountRouter(dataSource: DataSource): Router {
  const router = Router();
  const service = new DeletionService(dataSource);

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
        message: 'Yeu cau xoa da duoc tao. Vui long kiem tra email de xac nhan (trong 7 ngay).',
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
        message: `Tai khoan se duoc xoa vao ${result.scheduledDeletionAt.toISOString()}. Ban co the huy trong 7 ngay.`,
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
      res.json({ message: 'Da huy yeu cau xoa tai khoan.' });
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
