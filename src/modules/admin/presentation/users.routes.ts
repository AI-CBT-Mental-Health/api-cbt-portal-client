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
 *
 * ## Vì sao giữ raw SQL
 *
 * Ba thứ query builder không diễn đạt trực tiếp:
 *  - `TOP (n)` — MSSQL không nhận placeholder ở vị trí này (đã validate số
 *    nguyên [1, 200] ở zod).
 *  - `CASE WHEN … END` cho `hardBlock` (so sánh `phq9_score >= 15`).
 *  - `LIKE … ESCAPE '\\'` — Drizzle không có API `ESCAPE`.
 *
 * Tham số chuyển từ `@0`, `@1` (TypeORM) sang `${}` interpolation của Drizzle —
 * driver `node-mssql` tự đánh số thành `par0`, `par1`… nên **thứ tự**
 * placeholder phải khớp tuyệt đối với thứ tự xuất hiện trong SQL.
 */
import { Router } from 'express';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { type Db } from '../../../database/db.js';
import { rawRows } from '../../../database/drizzle/mssqlResult.js';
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
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  risk: z.enum(['highrisk', 'hardblock']).optional(),
  role: z.enum(['client', 'therapist', 'supervisor', 'admin']).optional(),
  search: z.string().trim().min(1).max(255).optional(),
  limit: z.preprocess(
    (v) => (v == null || v === '' ? 100 : Number(v)),
    z.number().int().min(1).max(200),
  ),
});

/** Staff nhan dang full identity (admin/supervisor). */
const STAFF_ROLES = roleGuard('admin', 'supervisor');

/** Shape row trả về từ raw SQL (alias camelCase để FE khớp `UserRecord`). */
interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  role: string;
  status: string;
  createdAt: string;
  phq9Score: number | null;
  severity: string | null;
  hardBlock: boolean | number | null;
  assignedCounselorId: string | null;
}

/**
 * Tra ve danh sach users kem thong tin client khi role='client'.
 *
 * 1 query cho user + client profile (LEFT JOIN de counselor/admin van
 * tra ve row binh thuong), sort `created_at DESC` (uu tien user moi tao).
 */
export function createAdminUsersRouter(db: Db): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth,
    STAFF_ROLES,
    validate({ query: querySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof querySchema> }).validatedQuery;
      const limit = q.limit;

      // Điều kiện động: giữ nguyên string SQL cho từng filter, nối bằng `AND`.
      // Bản TypeORM dùng `@${params.length}` — ở đây dùng fragment `sql` của
      // Drizzle để driver tự sinh tên param, khỏi phải đếm thủ công.
      const conditions: SQL[] = [sql`u.deleted_at IS NULL`];
      if (q.risk)
        conditions.push(
          sql`u.role = 'client' AND cp.phq9_score >= ${q.risk === 'hardblock' ? 15 : 10}`,
        );

      if (q.role) conditions.push(sql`u.role = ${q.role}`);

      // Search full_name hoac email — MSSQL dung LIKE khong phan biet
      // chu hoa/thuong. Escape ky tu wildcard `%` va `_` de tranh user bop
      // meo filter.
      if (q.search) {
        const escaped = q.search.replace(/[%_]/g, (m) => `\\${m}`);
        conditions.push(
          sql`(u.full_name LIKE ${`%${escaped}%`} ESCAPE '\\' OR u.email LIKE ${`%${escaped}%`} ESCAPE '\\')`,
        );
      }

      const result = await db.execute(sql`
        SELECT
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
        WHERE ${sql.join(conditions, sql` AND `)}
        ORDER BY u.created_at DESC, u.id ASC
        OFFSET ${(q.page - 1) * limit} ROWS FETCH NEXT ${limit} ROWS ONLY
      `);
      const totals = rawRows<{ total: number }>(
        await db.execute(
          sql`SELECT COUNT(*) AS total FROM users u LEFT JOIN client_profiles cp ON cp.user_id = u.id WHERE ${sql.join(conditions, sql` AND `)}`,
        ),
      );

      const rows = rawRows<AdminUserRow>(result).map((u) => ({
        ...u,
        // Driver `mssql` trả `BIT` dạng `boolean` sau map, nhưng raw SQL có thể
        // trả `0`/`1` — chuẩn hoá về boolean để FE không phải tự parse.
        hardBlock: Boolean(u.hardBlock),
      }));

      // Therapist email được mask vì viewer không phải staff. Ở route này cả
      // admin/supervisor đều staff nên chỉ mask khi caller không phải staff
      // (phòng trường hợp future mở rộng role).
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

      res.json({ users, total: Number(totals[0]?.total ?? 0), page: q.page, limit });
    }),
  );

  return router;
}
