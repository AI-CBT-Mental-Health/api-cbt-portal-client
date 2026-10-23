/**
 * Admin module — chi tiết nguời dùng + sửa thông tin + audit của một user.
 *
 * Các endpoint:
 *
 *   GET    /api/v1/admin/users/:id
 *     Trả về user kèm profile tương ứng (client/counselor/supervisor/admin),
 *     last_login_at, joined_at, audit_count (tổng số audit_log của user đó).
 *     Quyền: admin — tất cả; supervisor — chỉ user trong caseload
    *     (counselor mình supervise + client của counselor mình).
 *
 *   PATCH  /api/v1/admin/users/:id
 *     Body: { fullName?, email?, phone?, role?, status?, avatar?, imagePublicId? }
 *     Quyền: admin — sửa tất cả (trừ không cho đổi role của chính mình);
 *            supervisor — sửa counselor trong caseload + client của counselor đó,
 *            KHÔNG cho đổi role/status của admin.
 *     KHÔNG cho sửa passwordHash qua route này (đã có flow riêng qua /auth/...).
 *     Ghi audit_log: action='update_user', metadata.changes = { field: { old, new } }.
 *
    *   GET    /api/v1/admin/users/:id/audit
 *     Lịch sử hoạt động liên quan tới user này — cả lúc user là actor
 *     (người thực hiện) lẫn lúc user là entity (đối tượng bị tác động).
 *     Mounted lồng trong admin/users thay vì gọi sang /audit/actors/:id
 *     để ngữ cảnh "audit của user X" rõ ràng trên URL admin.
 *
 * Phân quyền supervisor — pattern rút từ `clients.routes.ts` và áp dụng
 * cho admin context. Supervisor bị giới hạn caseload:
 *   - counselor mà supervisor.counselorLinks chứa counselorId của mình
 *   - client của counselor đó (qua `assigned_counselor_id`)
    *   - admin KHÔNG BAO GIỜ nằm trong caseload supervisor (supervisor chỉ
 *     supervise counselor; không supervise admin khác).
 *
 * ## Hành vi TypeORM đã viết tay
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `repo.findOne({ where: { id } })` | `db.select().top(1).from(users).where(eq(users.id, id))` |
 * | `{ ...entity }` (JSON serialize toàn bộ field) | `{ ...row }` — Drizzle trả đúng field của bảng |
 * | `repo.update({ id }, partial)` | `db.update(users).set(patch).where(eq(users.id, id))` |
 * | `Date.toISOString()` | cột `mode: 'string'` đã là ISO string → trả thẳng |
 * | `dataSource.query('COUNT(*)', [id])` | `db.select({ n: count() })…` |
 */
import { Router } from 'express';
import { and, count, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { type Db } from '../../../database/db.js';
import {
  adminProfiles,
  auditLogs,
  clientProfiles,
  counselorProfiles,
  supervisorCounselor,
  supervisorProfiles,
  users,
} from '../../../database/drizzle/schema.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { AppError } from '../../../core/errors/AppError.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { ROLES, type Role } from '../../../config/constants.js';

/** Các field được phép update qua PATCH. */
    const updateSchema = z.object({
  fullName: z.string().trim().min(1).max(255).optional(),
  email: z.string().trim().email().max(255).optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(['active', 'inactive', 'locked']).optional(),
  avatar: z.string().trim().max(500).nullable().optional(),
  imagePublicId: z.string().trim().max(200).nullable().optional(),
});

/** Admin + supervisor mới được truy cập các route dưới đây. */
const STAFF_ROLES = roleGuard('admin', 'supervisor');

/** Shape user trả về cho FE — gộp user + profile. */
interface UserDetailResponse {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: string;
       status: string;
    phone: string | null;
    avatar: string | null;
    imagePublicId: string | null;
    joinedAt: string | null;
    lastLoginAt: string | null;
    failedLoginAttempts: number;
  };
  profile: Record<string, unknown> | null;
  auditCount: number;
    }

/**
 * Kiểm tra supervisor có quyền xem/sửa `targetUserId` không.
 *  - Admin: luôn OK.
 *  - Supervisor:
 *    - target là counselor nằm trong supervisor_counselor của mình → OK.
 *    - target là client có assigned_counselor_id nằm trong counselor của mình → OK.
 *    - target là supervisor/admin khác → 403.
 *  - Trường hợp khác (therapist không qua được STAFF_ROLES) → đã bị 403 từ trước.
    */
async function canAccessUser(
  db: Db,
  actor: { id: string; role: Role },
  targetUserId: string,
): Promise<boolean> {
  if (actor.role === 'admin') return true;
  if (actor.role !== 'supervisor') return false;

  // Tìm supervisor's counselorIds trong supervisor_counselor
    const counselorRows = await db
    .select({ counselorId: supervisorCounselor.counselorId })
    .from(supervisorCounselor)
    .where(
      and(
        eq(supervisorCounselor.supervisorId, actor.id),
        isNull(supervisorCounselor.deletedAt),
      ),
    );
  const counselorIds = counselorRows.map((r) => r.counselorId);

  if (counselorIds.length === 0) return false;

  // Target có phải counselor trong list?
    const targetRows = await db
    .select({ id: users.id, role: users.role })
    .top(1)
    .from(users)
    .where(eq(users.id, targetUserId));
  const targetUser = targetRows[0];
  if (!targetUser) return false;

  if (targetUser.role === 'therapist' && counselorIds.includes(targetUser.id)) {
    return true;
  }

  if (targetUser.role === 'client') {
      const profileRows = await db
      .select({ assignedCounselorId: clientProfiles.assignedCounselorId })
      .top(1)
      .from(clientProfiles)
      .where(eq(clientProfiles.userId, targetUserId));
    const assigned = profileRows[0]?.assignedCounselorId;
    if (assigned && counselorIds.includes(assigned)) {
      return true;
    }
  }

  return false;
}

/**
 * Lấy profile tương ứng với role.
 *
 * Bản TypeORM gọi `findOne` cho từng nhánh switch — 1 nhánh được chạy. Ở đây
 * map role → bảng Drizzle rồi query chung, ngắn gọn hơn và không cần 4 lần
 * copy `findOne`.
 */
const PROFILE_TABLE_BY_ROLE = {
  client: clientProfiles,
  therapist: counselorProfiles,
  supervisor: supervisorProfiles,
  admin: adminProfiles,
} as const;

async function loadProfileByRole(
  db: Db,
  userId: string,
  role: string,
): Promise<Record<string, unknown> | null> {
  const table =
    PROFILE_TABLE_BY_ROLE[role as keyof typeof PROFILE_TABLE_BY_ROLE] ?? null;
  if (!table) return null;
  const rows = await db
    .select()
    .top(1)
    .from(table)
    .where(eq(table.userId, userId));
  const row = rows[0];
  return row ? { ...row } : null;
}

export function createAdminUserDetailRouter(db: Db): Router {
  const router = Router();
  const audit = new AuditService(db);

  /**
   * GET /api/v1/admin/users/:id — user + profile + audit_count.
   */
  router.get(
    '/:id',
    requireAuth,
    STAFF_ROLES,
    validate({ params: z.object({ id: z.string().min(1).max(64) }) }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const actor = req.user!;

      const allowed = await canAccessUser(db, actor, id);
      if (!allowed) {
        throw AppError.forbidden(
          'Bạn không có quyền truy cập thông tin của người dùng này',
        );
      }

      const userRows = await db
        .select()
        .top(1)
        .from(users)
        .where(eq(users.id, id));
      const user = userRows[0];
      if (!user) throw AppError.notFound('User');

      const profile = await loadProfileByRole(db, id, user.role);

      // Đếm audit log của user — `COUNT(*)` chỉ tính row mà user là actor
      // (khớp SQL gốc `WHERE actor_id = @0`, **không** tính row user là entity).
      const auditCountRows = await db
        .select({ n: count() })
        .from(auditLogs)
        .where(and(eq(auditLogs.actorId, id), isNull(auditLogs.deletedAt)));

      const payload: UserDetailResponse = {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
            role: user.role,
          status: user.status,
          phone: user.phone,
          avatar: user.avatar,
          imagePublicId: user.imagePublicId,
          // Cột datetime2 `mode: 'string'` đã là ISO string → trả thẳng.
          joinedAt: user.joinedAt ?? null,
          lastLoginAt: user.lastLoginAt ?? null,
          failedLoginAttempts: user.failedLoginAttempts ?? 0,
        },
        profile,
        auditCount: Number(auditCountRows[0]?.n ?? 0),
      };

      res.json(payload);
    }),
  );

  /**
   * PATCH /api/v1/admin/users/:id — cập nhật thông tin user.
   * Body: updateSchema. Chỉ áp dụng những field có trong body (PATCH partial).
   */
  router.patch(
    '/:id',
    requireAuth,
    STAFF_ROLES,
    validate({
      params: z.object({ id: z.string().min(1).max(64) }),
      body: updateSchema,
    }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const actor = req.user!;
      const patch = req.body as z.infer<typeof updateSchema>;

      const allowed = await canAccessUser(db, actor, id);
      if (!allowed) {
        throw AppError.forbidden(
          'Bạn không có quyền chỉnh sửa người dùng này',
        );
      }

      const existingRows = await db
        .select()
        .top(1)
        .from(users)
        .where(eq(users.id, id));
      const existing = existingRows[0];
      if (!existing) throw AppError.notFound('User');

      // Quy tắc đặc biệt:
      //  - Không cho supervisor đổi role/status của admin (role !== 'supervisor'
      //    đã được gate bởi STAFF_ROLES, nhưng tránh race condition).
      //  - Admin không được tự đổi role của chính mình (chống lockout).
      //  - Supervisor không được đổi role của user thày 'admin'.
      if (actor.role === 'supervisor') {
        if (existing.role === 'admin') {
          throw AppError.forbidden(
            'Supervisor không thể chỉnh sửa tài khoản admin',
          );
        }
        if (patch.role === 'admin') {
          throw AppError.forbidden(
            'Supervisor không thể nâng quyền user lên admin',
          );
          }
      }
      if (actor.id === existing.id && patch.role && patch.role !== existing.role) {
        throw AppError.forbidden('Bạn không thể tự đổi role của chính mình');
      }

      // Email unique check nếu có thay đổi
      if (patch.email && patch.email !== existing.email) {
        const dupRows = await db
          .select({ id: users.id })
          .top(1)
          .from(users)
          .where(eq(users.email, patch.email));
        const dup = dupRows[0];
        if (dup && dup.id !== existing.id) {
          throw AppError.conflict('Email đã được sử dụng bởi người dùng khác');
        }
      }

      // Build diff cho audit metadata + tập field cần UPDATE.
      const changes: Record<string, { old: unknown; new: unknown }> = {};
      const fieldsToUpdate: Partial<typeof users.$inferInsert> = {};

      if (patch.fullName !== undefined && patch.fullName !== existing.fullName) {
        changes.fullName = { old: existing.fullName, new: patch.fullName };
        fieldsToUpdate.fullName = patch.fullName;
      }
      if (patch.email !== undefined && patch.email !== existing.email) {
        changes.email = { old: existing.email, new: patch.email };
        fieldsToUpdate.email = patch.email;
      }
      if (patch.phone !== undefined && patch.phone !== existing.phone) {
        changes.phone = { old: existing.phone, new: patch.phone };
        fieldsToUpdate.phone = patch.phone;
      }
        if (patch.role !== undefined && patch.role !== existing.role) {
        changes.role = { old: existing.role, new: patch.role };
        fieldsToUpdate.role = patch.role;
      }
      if (patch.status !== undefined && patch.status !== existing.status) {
        changes.status = { old: existing.status, new: patch.status };
        fieldsToUpdate.status = patch.status;
      }
      if (patch.avatar !== undefined && patch.avatar !== existing.avatar) {
        changes.avatar = { old: existing.avatar, new: patch.avatar };
        fieldsToUpdate.avatar = patch.avatar;
      }
      if (
        patch.imagePublicId !== undefined &&
        patch.imagePublicId !== existing.imagePublicId
      ) {
        changes.imagePublicId = {
          old: existing.imagePublicId,
          new: patch.imagePublicId,
        };
        fieldsToUpdate.imagePublicId = patch.imagePublicId;
      }

      if (Object.keys(changes).length === 0) {
        // Không có gì thay đổi — trả về user hiện tại, không ghi audit.
        res.json({ user: existing, changed: false });
        return;
      }

      await db.update(users).set(fieldsToUpdate).where(eq(users.id, id));
      const updatedRows = await db
        .select()
        .top(1)
        .from(users)
        .where(eq(users.id, id));
      const updated = updatedRows[0] ?? null;

      await audit.record({
        actorId: actor.id,
        action: 'update_user',
        entity: 'user',
        entityId: id,
        metadata: { changes },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json({ user: updated, changed: true, changes });
    }),
  );

  /**
   * GET /api/v1/admin/users/:id/audit — lịch sử hoạt động của user.
   * Pagination nhẹ qua ?limit (max 100). Cùng phân quyền như GET detail.
   */
  router.get(
    '/:id/audit',
    requireAuth,
    STAFF_ROLES,
    validate({
      params: z.object({ id: z.string().min(1).max(64) }),
      query: z.object({
        limit: z
          .preprocess(
            (v) => (v == null || v === '' ? 100 : Number(v)),
            z.number().int().min(1).max(100),
          )
          .optional(),
      }),
    }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const actor = req.user!;

      const allowed = await canAccessUser(db, actor, id);
      if (!allowed) {
        throw AppError.forbidden(
          'Bạn không có quyền xem audit của người dùng này',
        );
      }

      const limit = (req as unknown as { validatedQuery: { limit?: number } })
        .validatedQuery.limit ?? 100;

      const rows = await audit.list({ userId: id, limit });
      res.json({ auditLogs: rows, count: rows.length });
    }),
  );

  return router;
}