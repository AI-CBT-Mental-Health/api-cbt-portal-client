/**
 * Chọn giám sát viên phụ trách cho 1 client.
 *
 * ## Vì sao cần module này
 *
 * Bước duyệt của supervisor chỉ có ý nghĩa khi supervisor là người thực sự
 * phụ trách — nếu client tự chọn được supervisor thì ai cũng duyệt được cho
 * mình, và bước duyệt trở thành hình thức.
 *
 * Vì vậy server tự chọn, theo thứ tự ưu tiên:
 *
 * 1. **Supervisor phụ trách bác sĩ mà client đang xin kết nối** — đây là
 *    quan hệ trực tiếp nhất (`supervisor_counselor`). Client vừa chọn bác sĩ
 *    nên supervisor của bác sĩ đó mới là người hiểu chuyên môn mình đang
 *    tuyển.
 * 2. **Supervisor phụ trách bác sĩ hiện tại** của client (nếu đã được gán).
 * 3. **Bất kỳ supervisor nào đang hoạt động** — fallback để client không bị
 *    chặn vì hệ thống chưa cấu hình quan hệ phụ trách.
 *
 * Mỗi bước đều `NULL` an toàn: không tìm được thì trả `null` cho caller xử
 * lý (báo user, không tự ý chọn bừa).
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { type Db } from '../../../database/db.js';
import {
  clientProfiles,
  connectionRequests,
  supervisorCounselor,
  users,
} from '../../../database/drizzle/schema.js';

/**
 * Tìm supervisor phụ trách cho client.
 *
 * @param db
 * @param clientId - client cần tìm supervisor
 * @returns id của supervisor, hoặc `null` nếu không có ai phụ trách
 */
export async function resolveSupervisorForClient(
  db: Db,
  clientId: string,
  { allowFallback = true }: { allowFallback?: boolean } = {},
): Promise<string | null> {
  // ── Bước 1: supervisor của bác sĩ client đang xin kết nối ──────────────
  const pendingRows = await db
    .select({ counselorId: connectionRequests.counselorId })
    .from(connectionRequests)
    .where(
      and(
        eq(connectionRequests.clientId, clientId),
        inArray(connectionRequests.status, ['pending', 'approved', 'awaiting_client']),
        isNull(connectionRequests.deletedAt),
      ),
    );

  const counselorIds = [...new Set(pendingRows.map((r) => r.counselorId))];
  if (counselorIds.length > 0) {
    const sup = await firstSupervisorForCounselors(db, counselorIds);
    if (sup) return sup;
  }

  // ── Bước 2: supervisor của bác sĩ hiện tại ────────────────────────────
  const profileRows = await db
    .select({ assignedCounselorId: clientProfiles.assignedCounselorId })
    .top(1)
    .from(clientProfiles)
    .where(and(eq(clientProfiles.userId, clientId), isNull(clientProfiles.deletedAt)));

  const assigned = profileRows[0]?.assignedCounselorId ?? null;
  if (assigned) {
    const sup = await firstSupervisorForCounselors(db, [assigned]);
    if (sup) return sup;
  }

  if (!allowFallback) return null;

  // ── Bước 3: bất kỳ supervisor đang hoạt động ───────────────────────────
  const anyRows = await db
    .select({ id: users.id })
    .top(1)
    .from(users)
    .where(and(eq(users.role, 'supervisor'), eq(users.status, 'active'), isNull(users.deletedAt)));

  return anyRows[0]?.id ?? null;
}

/**
 * Supervisor đầu tiên (theo `supervisor_id` tăng dần — ổn định) phụ trách
 * một trong các bác sĩ đưa vào.
 */
async function firstSupervisorForCounselors(
  db: Db,
  counselorIds: string[],
): Promise<string | null> {
  if (counselorIds.length === 0) return null;

  const rows = await db
    .selectDistinct({ supervisorId: supervisorCounselor.supervisorId })
    .from(supervisorCounselor)
    .where(
      and(
        inArray(supervisorCounselor.counselorId, counselorIds),
        isNull(supervisorCounselor.deletedAt),
      ),
    );

  if (rows.length === 0) return null;

  // Sắp xếp để chọn ổn định — không phụ thuộc thứ tự row trả về từ DB.
  const sorted = [...rows].sort((a, b) => a.supervisorId.localeCompare(b.supervisorId));
  const candidate = sorted[0]?.supervisorId;
  if (!candidate) return null;

  // Chỉ chọn supervisor còn hoạt động — supervisor bị khoá không nhận việc.
  const activeRows = await db
    .select({ id: users.id })
    .top(1)
    .from(users)
    .where(
      and(
        eq(users.id, candidate),
        eq(users.role, 'supervisor'),
        eq(users.status, 'active'),
        isNull(users.deletedAt),
      ),
    );

  return activeRows[0]?.id ?? null;
}
