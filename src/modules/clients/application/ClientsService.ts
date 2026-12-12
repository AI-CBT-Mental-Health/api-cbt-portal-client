/**
 * Clients service — claim / reassign counselor, safety plan, crisis detection.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Bốn hành vi của TypeORM phải viết tay:
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `@DeleteDateColumn` tự thêm `deleted_at IS NULL` | `isNull(deletedAt)` **tường minh** ở mọi query đọc |
 * | `repo.update({ userId }, …)` (khóa không phải PK) | `UPDATE … WHERE user_id = ?` — cột `user_id` có index |
 * | `createQueryBuilder().update().execute()` | `db.update(table).set(…).where(…)` |
 * | `dataSource.query(sql, params)` với tham số theo **chỉ số** | `db.execute(sql.raw(...))` — MSSQL dùng `@0`, `@1`… |
 *
 * ## Vì sao `GET /` dùng raw SQL thay vì query builder
 *
 * Bản TypeORM dùng raw SQL có chủ đích: `getRawAndEntities` của driver MSSQL
 *
 * tự chèn `SELECT DISTINCT`, khiến MSSQL từ chối `ORDER BY` theo cột chưa
 * nằm trong select list. Ta giữ **nguyên** câu SQL và thứ tự tham số.
 *
 * `TOP (${top})` không nhận placeholder trong MSSQL — `top` đã ép về số
 * nguyên trong khoảng [1, 500] nên nối trực tiếp không phải SQL injection.
 */
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { cursorCondition, encodeCursor, type CursorPayload } from '../../../core/http/cursor.js';
import { type Db, withTx } from '../../../database/db.js';
import {
  clientProfiles,
  connectionRequests,
  crisisResources,
  safetyPlans,
  users,
} from '../../../database/drizzle/schema.js';
import {
  calculateSafetyPlanCompletion,
  validateSafetyPlan,
  type Hotline,
} from '../../safety-plan/domain/safetyPlan.js';
import { detectCrisis } from '../../crisis/domain/crisisDetector.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { assertCounselorCannotClaim, type ClaimActorRole } from '../domain/clientsRules.js';

/**
 * Row `safety_plans` thô — 7 cột `ntext` vẫn là chuỗi JSON thô.
 *
 * Trả nguyên row (chưa parse) để khớp hành vi cũ: route `GET /:id/safety-plan`
 * trả thẳng JSON, client tự parse. Muốn parse sẵn thì dùng `CrisisService`.
 */
export type SafetyPlanRow = typeof safetyPlans.$inferSelect;

/** Shape 1 dòng client trong danh sách. */
export interface ClientListRow {
  id: string;
  email: string | null;
  fullName: string;
  /** Biệt danh do bệnh nhân tự chọn. */
  nickname: string;
  /** Mã định danh toàn cục — phân biệt hai người trùng biệt danh. */
  uniqueCode: string;
  /** Tên hiển thị dựng sẵn: `Biệt danh (@mã)`. */
  displayName: string;
  /** Avatar người dùng (URL hoặc spec DiceBear) — `null` khi chưa đặt. */
  avatar: string | null;
  status: string;
  anonCode: string;
  totalSessions: number;
  lastSessionAt: string | null;
  assignedCounselorId: string | null;
}

/** Kết quả list có cursor — route trả `nextCursor` cho FE. */
export interface CursorPage<T> {
  items: T[];
  /** Cursor của trang kế tiếp — `null` = đã tới cuối danh sách. */
  nextCursor: string | null;
}

/**
 * Scope của cursor `GET /clients` — cursor của endpoint khác bị từ chối.
 */
export const CLIENT_CURSOR_SCOPE = 'clients';

export class ClientsService {
  constructor(private readonly db: Db) {}

  /* -------------------------------------------------------- claim/reassign */

  /**
   * Counselor tự nhận bệnh nhân chưa có counselor.
   *
   * Side-effect (ADR-001 §4.3): set `assigned_counselor_id` + huỷ mọi
   * connection request đang `pending` của bệnh nhân.
   *
   * Phase D — chỉ `supervisor` / `admin` được claim:
   * Việc gán bệnh nhân cho bác sĩ là **quyết định của giám sát viên** (xem
   * `assertCounselorCannotSelfAccept` trong connectionRequestService). Nếu bác
   * sĩ tự claim thì kênh duyệt của giám sát bị bỏ qua hoàn toàn và
   * `assigned_counselor_id` bị ghi thẳng bởi bác sĩ — đúng thứ mục tiêu
   * Phase D loại bỏ.
   */
  async claim(
    clientId: string,
    actor: { id: string; role: string },
  ): Promise<{
    clientId: string;
    assignedCounselorId: string | null | undefined;
    pendingCancelled: string[];
  }> {
    const client = await this.findUser(clientId);
    if (!client || client.role !== 'client') {
      throw AppError.notFound('client');
    }

    const profile = await this.findProfile(clientId);
    if (!profile) {
      throw AppError.notFound('client_profile');
    }

    // Claim chỉ khi chưa có counselor.
    if (profile.assignedCounselorId != null) {
      throw new AppError(
        ERROR_CODES.CONFLICT,
        `Benh nhan da co counselor (${profile.assignedCounselorId}). Dung PATCH /assigned-counselor de reassign.`,
      );
    }

    // Phase D — bác sĩ KHÔNG tự nhận bệnh nhân. Chỉ giám sát viên / admin
    // mới phân công được — bác sĩ chỉ được duyệt qua kênh của giám sát.
    const claimErr = assertCounselorCannotClaim(actor.role as ClaimActorRole);
    if (claimErr) {
      throw new AppError(ERROR_CODES.FORBIDDEN, claimErr);
    }

    // Therapist KHÔNG thể claim chính mình.
    if (actor.role === 'therapist' && actor.id === clientId) {
      throw new AppError(
        ERROR_CODES.FORBIDDEN,
        'Tham vấn viên không thể nhận chính mình làm thân chủ',
      );
    }

    const pending = await this.listPendingRequests(clientId);

    await withTx(async (tx) => {
      await tx
        .update(clientProfiles)
        .set({ assignedCounselorId: actor.id, updatedAt: new Date().toISOString() })
        .where(and(eq(clientProfiles.userId, clientId), isNull(clientProfiles.deletedAt)));

      if (pending.length > 0) {
        await tx
          .update(connectionRequests)
          .set({ status: 'cancelled', respondedAt: new Date().toISOString() })
          .where(
            and(
              eq(connectionRequests.clientId, clientId),
              eq(connectionRequests.status, 'pending'),
            ),
          );
      }
    });

    const updated = await this.findProfile(clientId);
    return {
      clientId,
      assignedCounselorId: updated?.assignedCounselorId,
      pendingCancelled: pending.map((p) => p.id),
    };
  }

  /**
   * Supervisor/admin đổi counselor của bệnh nhân.
   *
   * `counselorId = null` → bỏ counselor.
   */
  async reassign(
    clientId: string,
    counselorId: string | null,
    _actor: { id: string; role: string },
  ): Promise<{
    clientId: string;
    assignedCounselorId: string | null | undefined;
    previousCounselorId: string | null;
    pendingCancelled: string[];
    changed: boolean;
  }> {
    const client = await this.findUser(clientId);
    if (!client || client.role !== 'client') {
      throw AppError.notFound('client');
    }

    // Counselor (nếu có) phải tồn tại với role=therapist.
    if (counselorId != null) {
      const newCounselor = await this.findUser(counselorId);
      if (!newCounselor || newCounselor.role !== 'therapist') {
        throw AppError.notFound('counselor');
      }
    }

    const profile = await this.findProfile(clientId);
    if (!profile) {
      throw AppError.notFound('client_profile');
    }

    const previousCounselorId = profile.assignedCounselorId;
    // Idempotent: set cùng giá trị → không cancel peer.
    if (previousCounselorId === counselorId) {
      return {
        clientId,
        assignedCounselorId: profile.assignedCounselorId,
        previousCounselorId,
        pendingCancelled: [],
        changed: false,
      };
    }

    const pending = await this.listPendingRequests(clientId);

    await withTx(async (tx) => {
      await tx
        .update(clientProfiles)
        .set({ assignedCounselorId: counselorId, updatedAt: new Date().toISOString() })
        .where(and(eq(clientProfiles.userId, clientId), isNull(clientProfiles.deletedAt)));

      if (pending.length > 0) {
        await tx
          .update(connectionRequests)
          .set({ status: 'cancelled', respondedAt: new Date().toISOString() })
          .where(
            and(
              eq(connectionRequests.clientId, clientId),
              eq(connectionRequests.status, 'pending'),
            ),
          );
      }
    });

    const updated = await this.findProfile(clientId);
    return {
      clientId,
      assignedCounselorId: updated?.assignedCounselorId,
      previousCounselorId,
      pendingCancelled: pending.map((p) => p.id),
      changed: true,
    };
  }

  /* ----------------------------------------------------------- safety plan */

  /** Safety plan đang active của bệnh nhân. */
  /** Row `safety_plans` thô — 7 cột `ntext` vẫn là chuỗi JSON. */
  async getActiveSafetyPlan(clientId: string): Promise<SafetyPlanRow | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(safetyPlans)
      .where(
        and(
          eq(safetyPlans.clientId, clientId),
          eq(safetyPlans.isActive, true),
          isNull(safetyPlans.deletedAt),
        ),
      );
    return rows[0] ?? null;
  }

  /**
   * Ghi safety plan (Stanley-Brown 6 bước).
   *
   * Chỉ một plan active tại một thời điểm — deactivate plan cũ rồi tạo mới,
   * cả hai trong `withTx` để không có lúc 2 plan active cùng lúc.
   */
  async upsertSafetyPlan(params: {
    clientId: string;
    plan: {
      warningSigns: string[];
      internalCoping: string[];
      socialDistractions: string[];
      supportContacts: string[];
      professionalContacts: string[];
      lethalMeans: string[];
      reasonsToLive: string[];
      location: string;
      emergencyContact: string;
    };
    actorId: string | null;
  }): Promise<{
    plan: unknown;
    validation: ReturnType<typeof validateSafetyPlan>;
    completionPercent: number;
  }> {
    const validation = validateSafetyPlan(params.plan);
    const completion = calculateSafetyPlanCompletion(params.plan);
    const id = `sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    await withTx(async (tx) => {
      await tx
        .update(safetyPlans)
        .set({ isActive: false, updatedAt: now })
        .where(and(eq(safetyPlans.clientId, params.clientId), eq(safetyPlans.isActive, true)));

      await tx.insert(safetyPlans).values({
        id,
        clientId: params.clientId,
        // Cột `ntext` giữ JSON — serialize tường minh (TypeORM `simple-json` tự làm).
        warningSigns: JSON.stringify(params.plan.warningSigns),
        internalCoping: JSON.stringify(params.plan.internalCoping),
        socialDistractions: JSON.stringify(params.plan.socialDistractions),
        supportContacts: JSON.stringify(params.plan.supportContacts),
        professionalContacts: JSON.stringify(params.plan.professionalContacts),
        lethalMeans: JSON.stringify(params.plan.lethalMeans),
        reasonsToLive: JSON.stringify(params.plan.reasonsToLive),
        location: params.plan.location,
        emergencyContact: params.plan.emergencyContact,
        completionPercent: completion,
        isActive: true,
        // Cột DB tên `created_by` — KHÔNG phải `createdById` như entity TypeORM.
        createdBy: params.actorId,
        createdAt: now,
        updatedAt: now,
      });
    });

    const rows = await this.db.select().top(1).from(safetyPlans).where(eq(safetyPlans.id, id));

    return { plan: rows[0] ?? null, validation, completionPercent: completion };
  }

  /* --------------------------------------------------------------- crisis */

  /**
   * Phát hiện khủng hoảng từ text.
   *
   * Hotline lấy từ `crisis_resources` — chỉ dòng **chưa xoá**.
   */
  async detectCrisis(text: string, location?: string): Promise<ReturnType<typeof detectCrisis>> {
    const hotlines = await this.db
      .select()
      .from(crisisResources)
      .where(isNull(crisisResources.deletedAt));

    return detectCrisis(text, {
      hotlines: hotlines.map((h) => ({
        id: h.id,
        name: h.name,
        phone: h.phone,
        // Cột `type` là `nvarchar` — ép về union domain (CHECK constraint
        // `CK_cr_type` đã ràng buộc 5 giá trị này ở DB).
        type: h.type as Hotline['type'],
        region: h.region ?? undefined,
      })),
      location,
    });
  }

  /* ------------------------------------------------------------------ list */

  /**
   * Danh sách bệnh nhân.
   *
   * Chỉ nhân viên y tế được xem — client không có quyền xem danh sách người
   * khác. Therapist chỉ thấy bệnh nhân đã được giám sát viên phân công cho
   * mình (không thấy bệnh nhân chưa gán). Supervisor/admin xem toàn bộ.
   *
   * ## Vì sao 2 query thay vì 1 query có JOIN
   *
   * Bản TypeORM dùng raw SQL (`dataSource.query`) với lý do: `getRawAndEntities`
   * của driver MSSQL tự chèn `SELECT DISTINCT`, khiến MSSQL từ chối `ORDER BY`
   * theo cột chưa nằm trong select list. Đó là **hạn chế của TypeORM**, không
   * phải của MSSQL — Drizzle không tự chèn DISTINCT nên vấn đề không tồn tại.
   *
   * Ngoài ra driver MSSQL của Drizzle 1.0 RC không expose `.top()`/`.limit()`
   * trên select có `join` (xem `QuizService`, `DashboardService` — cùng lỗi
   * type). Vì vậy tách 2 query:
   *
   * 1. Lọc `client_profiles` theo điều kiện → ra danh sách `user_id`.
   * 2. Lấy `users` theo `IN (...)` + `role='client'`, `ORDER BY full_name`,
   *    `TOP (n)`.
   *
   * Kết quả tương đương JOIN INNER: `cp.user_id = u.id` + `u.role='client'`.
   *
   * ## Cursor pagination (keyset)
   *
   * Sort theo `users.full_name` (ASC) + tie-breaker `users.id`. Vì vậy cursor
   * chứa `{ value: fullName, id }` — xem `core/http/cursor.ts`.
   */
  async listClients(filter: {
    role: string;
    actorId: string;
    counselorId?: string;
    status?: string;
    unassigned?: boolean;
    limit: number;
    cursor?: CursorPayload | null;
  }): Promise<CursorPage<ClientListRow>> {
    const conditions = [isNull(clientProfiles.deletedAt)];

    // Counselor CHỈ thấy bệnh nhân đã được giám sát viên gán cho mình. Bệnh
    // nhân chưa gán (đang chờ duyệt) không được lộ cho bất kỳ therapist nào —
    // việc phân công là quyết định của giám sát viên.
    if (filter.role === 'therapist') {
      conditions.push(eq(clientProfiles.assignedCounselorId, filter.actorId));
    }
    if (filter.unassigned) {
      conditions.push(isNull(clientProfiles.assignedCounselorId));
    }
    if (filter.counselorId) {
      conditions.push(eq(clientProfiles.assignedCounselorId, filter.counselorId));
    }
    if (filter.status) {
      conditions.push(eq(clientProfiles.status, filter.status));
    }

    const profileRows = await this.db
      .select({
        userId: clientProfiles.userId,
        status: clientProfiles.status,
        anonCode: clientProfiles.anonCode,
        totalSessions: clientProfiles.totalSessions,
        lastSessionAt: clientProfiles.lastSessionAt,
        assignedCounselorId: clientProfiles.assignedCounselorId,
      })
      .from(clientProfiles)
      .where(and(...conditions));

    if (profileRows.length === 0) return { items: [], nextCursor: null };

    const profileByUser = new Map(profileRows.map((p) => [p.userId, p]));

    // `top` đã ép về số nguyên trong khoảng [1, 500] ở route.
    const top = Math.min(Math.max(Number(filter.limit) || 200, 1), 500);

    const userConditions = [
      inArray(users.id, [...profileByUser.keys()]),
      eq(users.role, 'client'),
      isNull(users.deletedAt),
    ];

    const cursorFilter = cursorCondition(users.fullName, 'asc', users.id, filter.cursor ?? null);
    if (cursorFilter) userConditions.push(cursorFilter);

    const userRows = await this.db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        nickname: users.nickname,
        uniqueCode: users.uniqueCode,
        avatar: users.avatar,
      })
      // `limit + 1` → dòng thừa biết ngay còn trang sau hay không.
      .top(top + 1)
      .from(users)
      .where(and(...userConditions))
      .orderBy(asc(users.fullName), asc(users.id));

    const hasMore = userRows.length > top;
    const pageRows = hasMore ? userRows.slice(0, top) : userRows;

    const items = pageRows.map((u) => {
      const profile = profileByUser.get(u.id);
      return {
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        nickname: u.nickname,
        uniqueCode: u.uniqueCode,
        displayName: formatDisplayIdentity(u.nickname, u.uniqueCode),
        avatar: u.avatar ?? null,
        status: profile?.status ?? 'active',
        anonCode: profile?.anonCode ?? '',
        totalSessions: profile?.totalSessions ?? 0,
        lastSessionAt: profile?.lastSessionAt ?? null,
        assignedCounselorId: profile?.assignedCounselorId ?? null,
      };
    });

    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            value: last.fullName,
            id: last.id,
            kind: 'text',
            scope: CLIENT_CURSOR_SCOPE,
          })
        : null;

    return { items, nextCursor };
  }

  /* --------------------------------------------------------------- private */

  /** User theo id (chưa xoá). */
  private async findUser(id: string): Promise<{ id: string; role: string } | null> {
    const rows = await this.db
      .select({ id: users.id, role: users.role })
      .top(1)
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    return rows[0] ?? null;
  }

  /** `client_profiles` theo `user_id` (chưa xoá). */
  private async findProfile(clientId: string): Promise<typeof clientProfiles.$inferSelect | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(clientProfiles)
      .where(and(eq(clientProfiles.userId, clientId), isNull(clientProfiles.deletedAt)));
    return rows[0] ?? null;
  }

  /** Connection request đang `pending` của bệnh nhân. */
  private async listPendingRequests(clientId: string): Promise<Array<{ id: string }>> {
    return this.db
      .select({ id: connectionRequests.id })
      .from(connectionRequests)
      .where(
        and(
          eq(connectionRequests.clientId, clientId),
          eq(connectionRequests.status, 'pending'),
          isNull(connectionRequests.deletedAt),
        ),
      );
  }
}
