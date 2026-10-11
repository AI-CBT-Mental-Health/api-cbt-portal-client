/**
 * Admin module — hồ sơ quản trị viên.
 *
 * Truoc day `GET /admins` nam trong content router (mount o `/`) nen bat ky ai
 * cung goi duoc, khong can dang nhap. Ho so quan tri vien la du lieu nhay cam
 * nen chuyen ra module rieng va bat buoc `requireAuth` + `roleGuard`.
 */
import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { getCacheStats } from '../../../core/cache/index.js';

/** Chi quan tri vien va giam sat duoc xem danh sach ho so quan tri. */
const ADMIN_ROLES = roleGuard('admin', 'supervisor');

export function createAdminsRouter(dataSource: DataSource): Router {
  const router = Router();

  /** GET /api/v1/admins — danh sach ho so quan tri vien. */
  router.get(
    '/',
    requireAuth,
    ADMIN_ROLES,
    asyncHandler(async (_req, res) => {
      const repo = dataSource.getRepository('admin_profiles');
      const admins = await repo.find();
      res.json({ admins });
    }),
  );

  /**
   * GET /api/v1/admins/redis-stats — snapshot cache stats (cost, hit rate, top keys).
   *
   * Multi-instance ready: `instanceCount` env cho biet co bao nhieu Redis node.
   * Cost (`vndSpentMonth`) la tong tren instance hien tai; cross-instance aggregate
   * can Redis INCRBY (chua implement, out-of-scope MVP).
   */
  router.get(
    '/redis-stats',
    requireAuth,
    roleGuard('admin'),
    asyncHandler(
      // eslint-disable-next-line @typescript-eslint/require-await
      async (_req, res) => {
        res.json(getCacheStats());
      },
    ),
  );

  return router;
}
