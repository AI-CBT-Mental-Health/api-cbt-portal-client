/**
 * Admin module — hồ sơ quản trị viên.
 *
 * Truoc day `GET /admins` nam trong content router (mount o `/`) nen bat ky ai
 * cung goi duoc, khong can dang nhap. Ho so quan tri vien la du lieu nhay cam
 * nen chuyen ra module rieng va bat buoc `requireAuth` + `roleGuard`.
 */
import { Router } from 'express';
import { type Db } from '../../../database/db.js';
import { adminProfiles } from '../../../database/drizzle/schema.js';
import { asyncHandler } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { getCacheStats } from '../../../core/cache/index.js';

/** Chi quan tri vien va giam sat duoc xem danh sach ho so quan tri. */
const ADMIN_ROLES = roleGuard('admin', 'supervisor');

export function createAdminsRouter(db: Db): Router {
  const router = Router();

     /** GET /api/v1/admins — danh sach ho so quan tri vien. */
  router.get(
    '/',
    requireAuth,
    ADMIN_ROLES,
    asyncHandler(async (_req, res) => {
      const admins = await db.select().from(adminProfiles);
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
      async (_req, res) => {
        const stats = await getCacheStats();
        res.json(stats);
      },
    ),
  );

  return router;
}