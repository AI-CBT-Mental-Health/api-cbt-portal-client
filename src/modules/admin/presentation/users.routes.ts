/**
 * Admin module — danh sách người dùng.
 *
 * Endpoint `GET /api/v1/admin/users` trả về danh sách user theo role để admin
 * / supervisor quản lý toàn bộ tài khoản (client, therapist, supervisor,
 * admin). Kèm theo phq9_score + severity + hard_block của client (JOIN
 * `client_profiles`) để hỗ trợ lọc "high-risk" / "hard-block" ở FE
 * (AdminUsersPage).
 *
 * Lưu ý phân quyền:
 *  - Chỉ admin + supervisor mới được xem full list (bao gồm email).
 *  - Therapist email được mask vì viewer không phải staff — pattern này
 *    cũng dùng trong `clients.routes.ts` để bảo vệ PII giữa các role.
 */
import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';

/**
 * Zod schema cho query string.
 *
 *   role   : optional, loc theo 1 role cu the.
 *   search : optional, LIKE full_name hoac email.
 *   limit  : optional, 1-200, default 100.
 */
const querySchema = z.object({
  role: z
    .enum(['client', 'therapist', 'supervisor', 'admin'])
    .optional(),
  search: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional(),
  limit: z
    .preprocess((v) => (v == null || v === '' ? 100 : Number(v)), z.number().int().min(1).max(200)),
});

/** Staff nhan dang full identity (admin/supervisor). */
const STAFF_ROLES = roleGuard('admin', 'supervisor');

/**
 * Tra ve danh sach users kem thong tin client khi role='client'.
 *
 * Lay qua `dataSource.query` (raw SQL) de:
 *  - 1 query cho user + client profile (LEFT JOIN de counselor/admin van
 *    tra ve row binh thuong).
 *  - Sort theo `created_at DESC` (uu tien user moi tao).
 *  - `TOP (n)` chen truc tiep vao SQL vi MSSQL khong nhan placeholder o
 *    vi tri nay (da duoc validate so nguyen [1, 200] o zod).
 */
export function createAdminUsersRouter(dataSource: DataSource): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth,
    STAFF_ROLES,
    validate({ query: querySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof querySchema> })
        .validatedQuery;
      const limit = q.limit;
      const conditions: string[] = ['1=1'];
      const params: unknown[] = [];

      if (q.role) {
        conditions.push(`u.role = @${params.length}`);
        params.push(q.role);
      }

      // Search full_name hoac email — MSSQL dung LIKE khong phan biet
      // chu hoa/thuong. Escape ky tu wildcard `%` va `_` de tranh user bop
      // meo filter.
      if (q.search) {
        const escaped = q.search.replace(/[%_]/g, (m) => `\\${m}`);
        conditions.push(
          `(u.full_name LIKE @${params.length} ESCAPE '\\' OR u.email LIKE @${
            params.length + 1
          } ESCAPE '\\')`,
        );
        params.push(`%${escaped}%`, `%${escaped}%`);
      }

      // Cot SELECT giu alias camelCase de FE khop voi type UserRecord.
      type AdminUserRow = {
        id: string;
        email: string;
        fullName: string;
        role: string;
        status: string;
        createdAt: Date;
        phq9Score: number | null;
        severity: string | null;
        hardBlock: boolean;
        assignedCounselorId: string | null;
      };

      const rows = (await dataSource.query(
        `
        SELECT TOP (${limit})
          u.id,
          u.email,
          u.full_name AS fullName,
          u.role,
          u.status,
          u.created_at AS createdAt,
          cp.phq9_score AS phq9Score,
          cp.severity,
          CASE
            WHEN u.role <> 'client' THEN CAST(0 AS BIT)
            WHEN cp.phq9_score >= 15 THEN CAST(1 AS BIT)
            ELSE CAST(0 AS BIT)
          END AS hardBlock,
          cp.assigned_counselor_id AS assignedCounselorId
        FROM users u
        LEFT JOIN client_profiles cp ON cp.user_id = u.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY u.created_at DESC, u.id ASC
        `,
        params,
      )) as AdminUserRow[];

      // Therapist email được mask vì viewer không phải staff — pattern
      // này đã có trong `clients.routes.ts` (`maskClientForTherapist`). Ở
      // route này cả admin/supervisor đều staff nên chỉ mask khi caller
      // không phải staff (phòng trường hợp future mở rộng role).
      const viewerRole = req.user?.role;
      const isStaff = viewerRole === 'admin' || viewerRole === 'supervisor';
      const users = rows.map((u) => {
        if (isStaff) return u;
        // Non-staff viewer (không xảy ra với guard hiện tại nhưng giữ để
        // future-proof): mask fullName + email của therapist.
        if (u.role === 'therapist') {
          return {
            ...u,
            fullName: maskFullName(u.fullName) ?? u.fullName,
            email: null,
          };
        }
        return u;
      });

      res.json({ users });
    }),
  );

  return router;
}
