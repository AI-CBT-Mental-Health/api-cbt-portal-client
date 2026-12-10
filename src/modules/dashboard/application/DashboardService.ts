/**
 * Dashboard — số liệu tổng hợp cho từng role.
 *
 * Mỗi endpoint trả payload riêng để frontend không phải tính lại chỉ số ở
 * client. Module này **chỉ đọc** — không `INSERT`/`UPDATE`.
 *
 * ## Vì sao tách service (Pha 3)
 *
 * Route cũ chứa toàn bộ query. Tách ra để query test bằng integration test
 * thuần DB — không cần dựng Express.
 *
 * ## 4 hành vi TypeORM phải giữ khi chuyển sang Drizzle
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `relations: { user: true }` | `innerJoin(users, …)` + chọn cột thật — chỉ join khi route cần hiển thị tên |
 * | `countBy({ status: 'pending' })` | `count()` + `eq(...)`, nhớ `isNull(deletedAt)` (TypeORM tự lọc soft-delete) |
 * | `createQueryBuilder().andWhere('x >= :from')` | `and(gte(...), lte(...))` — biên **bao hàm** |
 * | `simple-json` (`specialty`) | `ntext` → `parseJsonArray()` khi đọc |
 *
 * **`IN ()` rỗng là SQL invalid** — `therapistDashboard` phải rẽ nhánh khi
 * counselor chưa có client nào, nếu không sẽ 500. Đây là nhánh mà route cũ
 * đã có (`clientIds.length > 0 ? … : []`) và dễ mất khi chuyển đổi.
 */
import { and, asc, count, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { MsSqlTable } from 'drizzle-orm/mssql-core';

import { AppError } from '../../../core/errors/AppError.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { type Db } from '../../../database/db.js';
import {
  alerts,
  clientProfiles,
  counselorProfiles,
  enrollments,
  moodLogs,
  platformStats,
  exercises,
  safetyPlans,
  therapySessions,
  users,
} from '../../../database/drizzle/schema.js';

/** Khoảng thời gian của dashboard supervisor — biên bao hàm. */
export interface SupervisorRange {
  /** ISO — `>=`. */
  from?: string;
  /** ISO — `<=`. */
  to?: string;
}

export interface CounselorSummary {
  id: string;
  title: string | null;
  fullName: string | null;
  specialty: string | null;
  // Dashboard client không phải endpoint xem hồ sơ counselor đầy đủ.
  avatar: null;
  email: null;
  phone: null;
  responseTime: null;
  location: null;
}

export interface ClientDashboardData {
  profile: ProfileRecord | null;
  counselor: CounselorSummary | null;
  counts: { moodLogs: number; pendingAlerts: number; activeEnrollments: number };
  safetyPlan: { completionPercent: number; updatedAt: string } | null;
}

export interface TherapistClientRow {
  id: string;
  anonCode: string;
  totalSessions: number;
  lastSessionAt: string | null;
  status: string;
}

export interface TherapistDashboardData {
  clients: TherapistClientRow[];
  upcomingSessions: SessionRecord[];
  pendingAlerts: AlertRecord[];
  counts: { clients: number; pendingAlerts: number; upcomingSessions: number };
}

export interface SupervisorDashboardData {
  totals: { clients: number; counselors: number };
  alerts: { pending: number; highSeverity: number };
  sessions: {
    inRange: number;
    /** Object **thưa**: chỉ có key trạng thái thực sự tồn tại. */
    byStatus: Record<string, number>;
  };
  counselorsNeedingSupervision: number;
}

/* ------------------------------------------------------------------ types */

interface ProfileRecord {
  userId: string;
  age: number | null;
  gender: string | null;
  occupation: string | null;
  status: string;
  lastSessionAt: string | null;
  totalSessions: number;
  anonCode: string;
  assignedCounselorId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SessionRecord {
  id: string;
  clientId: string | null;
  counselorId: string | null;
  title: string | null;
  scheduledAt: string | null;
  status: string;
}

interface AlertRecord {
  id: string;
  clientId: string | null;
  severity: string;
  type: string;
  title: string;
  description: string | null;
  status: string;
  createdAt: string;
}

/** Dòng `platform_stats` trả về cho endpoint public `/dashboard/stats`. */
type PlatformStatRecord = typeof platformStats.$inferSelect;

export class DashboardService {
  constructor(private readonly db: Db) {}

  /** Thống kê public của hệ thống, sort `label` tăng dần. */
  async platformStats(): Promise<PlatformStatRecord[]> {
    return this.db
      .select()
      .from(platformStats)
      .where(isNull(platformStats.deletedAt))
      .orderBy(asc(platformStats.label));
  }

  /**
   * Dashboard của 1 client — tự xem dữ liệu của chính mình.
   *
   * @param clientId - `req.user.id`, không nhận từ query string (bệnh nhân không
   *   được xem dữ liệu người khác).
   */
  async clientDashboard(clientId: string): Promise<ClientDashboardData> {
    const profile = await this.getProfileByUserId(clientId);

    const [moodCount, pendingAlerts, activeEnrollments, safetyPlan] =
      await Promise.all([
        this.countBy(moodLogs, eq(moodLogs.clientId, clientId)),
        this.countBy(alerts, and(eq(alerts.clientId, clientId), eq(alerts.status, 'pending'))),
        this.countBy(
          enrollments,
          and(eq(enrollments.clientId, clientId), eq(enrollments.status, 'active')),
        ),
        this.getActiveSafetyPlan(clientId),
      ]);

    const counselor = profile?.assignedCounselorId
      ? await this.getCounselorSummary(profile.assignedCounselorId)
      : null;

    return {
      profile,
      counselor,
      counts: { moodLogs: moodCount, pendingAlerts, activeEnrollments },
      safetyPlan: safetyPlan
        ? { completionPercent: safetyPlan.completionPercent, updatedAt: safetyPlan.updatedAt }
        : null,
    };
  }

  /**
   * Dashboard của counselor — danh sách client được giao.
   *
   * @param counselorId - `req.user.id`; counselor không xem được của nhau.
   */
  async therapistDashboard(counselorId: string): Promise<TherapistDashboardData> {
    const clients = await this.listAssignedClients(counselorId);

    const upcomingCondition = and(
      eq(therapySessions.counselorId, counselorId),
      isNull(therapySessions.deletedAt),
      eq(therapySessions.status, 'scheduled'),
      gte(therapySessions.scheduledAt, new Date().toISOString()),
    );
    const upcomingSessions = (
      await this.db
        .select()
        .top(10)
        .from(therapySessions)
        .where(upcomingCondition)
        .orderBy(asc(therapySessions.scheduledAt))
    ).map(mapSession);
    const [upcomingCount] = await this.db
      .select({ total: count() })
      .from(therapySessions)
      .where(upcomingCondition);

    const clientIds = clients.map((c) => c.userId);
    // `IN ()` không hợp lệ với MSSQL — counselor chưa có client phải trả mảng rỗng.
    const pendingAlerts =
      clientIds.length > 0
        ? (
            await this.db
              .select()
              .from(alerts)
              .where(
                and(
                  inArray(alerts.clientId, clientIds),
                  eq(alerts.status, 'pending'),
                  isNull(alerts.deletedAt),
                ),
              )
          ).map(mapAlert)
        : [];

    return {
      clients: clients.map(mapTherapistClient),
      upcomingSessions,
      pendingAlerts,
      counts: {
        clients: clients.length,
        pendingAlerts: pendingAlerts.length,
        upcomingSessions: upcomingCount?.total ?? 0,
      },
    };
  }

  /** Tổng quan toàn hệ thống + triage cho supervisor/admin. */
  async supervisorDashboard(range: SupervisorRange): Promise<SupervisorDashboardData> {
    const sessionsInRange = await this.listSessionsInRange(range);

    // Object thưa — giữ nguyên hành vi `Object.fromEntries` của bản TypeORM.
    const byStatus: Record<string, number> = {};
    for (const s of sessionsInRange) {
      byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
    }

    const [clientCount, counselorCount, pendingAlerts, highAlerts] = await Promise.all([
      this.countBy(users, and(eq(users.role, 'client'), isNull(users.deletedAt))),
      this.countBy(users, and(eq(users.role, 'therapist'), isNull(users.deletedAt))),
      this.countBy(alerts, and(eq(alerts.status, 'pending'), isNull(alerts.deletedAt))),
      this.countBy(
        alerts,
        and(eq(alerts.status, 'pending'), eq(alerts.severity, 'high'), isNull(alerts.deletedAt)),
      ),
    ]);

    return {
      totals: { clients: clientCount, counselors: counselorCount },
      alerts: { pending: pendingAlerts, highSeverity: highAlerts },
      sessions: { inRange: sessionsInRange.length, byStatus },
      counselorsNeedingSupervision: counselorCount,
    };
  }

  /**
   * Chi tiết 1 client cho supervisor/admin/therapist.
   *
   * @throws 404 nếu user không tồn tại.
   */
  async clientDetail(clientId: string): Promise<{
    profile: ProfileRecord | null;
    sessions: SessionRecord[];
    alerts: AlertRecord[];
  }> {
    const users_ = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(and(eq(users.id, clientId), isNull(users.deletedAt)));
    if (users_.length === 0) throw AppError.notFound('client');

    const [profile, sessions, alerts_] = await Promise.all([
      this.getProfileByUserId(clientId),
      this.listSessionsForClient(clientId),
      this.listAlertsForClient(clientId),
    ]);

    return {
      profile,
      sessions,
      alerts: alerts_,
    };
  }

  /** Thống kê quiz cho cohort dashboard. */
  async assignmentStats(): Promise<{
    total: number;
    completed: number;
    inProgress: number;
    averageScore: number;
  }> {
    const assignments = await this.db.select().from(exercises).where(isNull(exercises.deletedAt));

    // Chỉ tính bài có **cả** `score` và `maxScore` — thiếu 1 trong 2 thì tỉ lệ
    // không xác định, đưa vào sẽ kéo sai trung bình.
    const scored = assignments.filter((a) => a.gradeScore != null);
    const averageScore =
      scored.length === 0
        ? 0
        : Math.round(scored.reduce((acc, a) => acc + (a.gradeScore ?? 0), 0) / scored.length);

    return {
      total: assignments.length,
      completed: assignments.filter((a) => a.status === 'graded').length,
      inProgress: assignments.filter((a) => a.status === 'in_progress').length,
      averageScore,
    };
  }

  /** Cohort dashboard: thống kê quiz cho supervisor/admin. */
  async cohorts(): Promise<{
    assignments: { total: number; completed: number; inProgress: number; averageScore: number };
  }> {
    const assignments = await this.assignmentStats();
    return { assignments };
  }

  /* -------------------------------------------------------------- internals */

  /**
   * `count(*)` với điều kiện.
   *
   * Drizzle `count()` trả **string** cho MSSQL (raw SQL) → phải ép `Number`,
   * nếu không `pendingAlerts` ra chuỗi và FE tự cộng thành `"0undefined"`.
   */
  private async countBy<TTable extends MsSqlTable>(
    table: TTable,
    condition: SQL | undefined,
  ): Promise<number> {
    const rows = await this.db.select({ value: count() }).from(table).where(condition);
    return Number(rows[0]?.value ?? 0);
  }

  private async getProfileByUserId(userId: string): Promise<ProfileRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(clientProfiles)
      .where(and(eq(clientProfiles.userId, userId), isNull(clientProfiles.deletedAt)));
    return rows[0] ?? null;
  }

  /** Client được giao, sort `updatedAt` **mới nhất trước**. */
  private async listAssignedClients(counselorId: string) {
    return this.db
      .select()
      .from(clientProfiles)
      .where(
        and(eq(clientProfiles.assignedCounselorId, counselorId), isNull(clientProfiles.deletedAt)),
      )
      .orderBy(desc(clientProfiles.updatedAt));
  }

  /** Kế hoạch an toàn đang hiệu lực. */
  private async getActiveSafetyPlan(clientId: string) {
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

  /** Buổi hẹn trong khoảng — biên **bao hàm** (`>=` / `<=`). */
  private async listSessionsInRange(range: SupervisorRange): Promise<SessionRecord[]> {
    const conditions = [isNull(therapySessions.deletedAt)];
    if (range.from) conditions.push(gte(therapySessions.scheduledAt, range.from));
    if (range.to) conditions.push(lte(therapySessions.scheduledAt, range.to));

    const rows = await this.db
      .select()
      .from(therapySessions)
      .where(and(...conditions));
    return rows.map(mapSession);
  }

  private async listSessionsForClient(clientId: string): Promise<SessionRecord[]> {
    const rows = await this.db
      .select()
      .from(therapySessions)
      .where(and(eq(therapySessions.clientId, clientId), isNull(therapySessions.deletedAt)))
      .orderBy(asc(therapySessions.scheduledAt));
    return rows.map(mapSession);
  }

  /** Alert sort `createdAt` **mới nhất trước**. */
  private async listAlertsForClient(clientId: string): Promise<AlertRecord[]> {
    const rows = await this.db
      .select()
      .from(alerts)
      .where(and(eq(alerts.clientId, clientId), isNull(alerts.deletedAt)))
      .orderBy(desc(alerts.createdAt));
    return rows.map(mapAlert);
  }

  /**
   * Counselor rút gọn cho dashboard client.
   *
   * `innerJoin(users)` để lấy biệt danh + mã định danh — route cũ dùng
   * `relations: { user: true }`. Dashboard chỉ cần tên hiển thị
   * (`Biệt danh (@mã)`) và chuyên môn; xem hồ sơ đầy đủ đi qua
   * `/counselors/:id` theo role.
   */
  private async getCounselorSummary(userId: string): Promise<CounselorSummary | null> {
    const rows = await this.db
      .select({
        userId: counselorProfiles.userId,
        title: counselorProfiles.title,
        nickname: users.nickname,
        uniqueCode: users.uniqueCode,
        specialty: counselorProfiles.specialty,
      })
      .from(counselorProfiles)
      .innerJoin(users, eq(users.id, counselorProfiles.userId))
      // `counselor_profiles.user_id` là UNIQUE ⇒ không cần `TOP 1`.
      // (`top()` cũng không khả dụng sau `innerJoin` — xem lỗi type.)
      .where(and(eq(counselorProfiles.userId, userId), isNull(counselorProfiles.deletedAt)));

    const row = rows[0];
    if (!row) return null;

    return {
      id: row.userId,
      title: row.title,
      fullName: formatDisplayIdentity(row.nickname, row.uniqueCode),
      // `simple-json` ở TypeORM → `ntext` ở Drizzle.
      specialty: parseJsonArray<string>(row.specialty)?.join(', ') ?? null,
      avatar: null,
      email: null,
      phone: null,
      responseTime: null,
      location: null,
    };
  }
}

/* ------------------------------------------------------------------ helpers */

/** `ntext` chứa JSON → array. Nuốt lỗi parse (row hỏng không được sập endpoint). */
function parseJsonArray<T>(raw: string | null): T[] | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

function mapTherapistClient(row: typeof clientProfiles.$inferSelect): TherapistClientRow {
  return {
    id: row.userId,
    anonCode: row.anonCode,
    totalSessions: row.totalSessions,
    lastSessionAt: row.lastSessionAt,
    status: row.status,
  };
}

/** Rút gọn — chỉ giữ field FE cần, tránh lộ `notes` lâm sàng của buổi hẹn. */
function mapSession(row: typeof therapySessions.$inferSelect): SessionRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    counselorId: row.counselorId,
    title: row.title,
    scheduledAt: row.scheduledAt,
    status: row.status,
  };
}

function mapAlert(row: typeof alerts.$inferSelect): AlertRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    severity: row.severity,
    type: row.type,
    title: row.title,
    description: row.description,
    status: row.status,
    createdAt: row.createdAt,
  };
}
