/**
 * Dashboard — số liệu tổng hợp cho từng role.
 *
 * Mỗi endpoint trả payload riêng để frontend không phải tính lại chỉ số ở
 * client. Module này **chỉ đọc** — không `INSERT`/`UPDATE`.
 *
 * ## Vì sao tách service (Pha 3)
 *
 * Route cũ chứa toàn bộ query + 2 hàm thuần (`severityDistribution`,
 * `buildPhqTrend`). Tách ra để 2 hàm thuần test được **không cần DB**, còn
 * query thì test bằng integration test thuần DB — không cần dựng Express.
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
 *
 * ## `clientSeverity` luôn đủ 5 khoá
 *
 * `severityDistribution` khởi tạo cả 5 mức trước khi đếm: FE lập biểu đồ 5
 * cột cố định, thiếu khoá (khi nhóm rỗng) là mất cột — không phải lỗi JS.
 * Ngược lại `sessions.byStatus` là **object thưa** (giống hệt `Object.fromEntries`
 * của bản TypeORM): nhóm rỗng thì không có key. Hai hàm này cố ý khác nhau.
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
  gad7Assessments,
  moodLogs,
  phq9Assessments,
  platformStats,
  quizAssignments,
  safetyPlans,
  therapySessions,
  users,
} from '../../../database/drizzle/schema.js';
import { SEVERITY_LABEL_VI, type Severity } from '../../../config/constants.js';

/** 5 mức độ chuẩn — thứ tự cố định để FE không phải sắp xếp. */
const SEVERITY_KEYS = ['minimal', 'mild', 'moderate', 'moderately-severe', 'severe'] as const;

export type SeverityKey = (typeof SEVERITY_KEYS)[number];

/** Khoảng thời gian của dashboard supervisor — biên bao hàm. */
export interface SupervisorRange {
  /** ISO — `>=`. */
  from?: string;
  /** ISO — `<=`. */
  to?: string;
}

/** Row PHQ-9 tối thiểu để tính xu hướng. */
export interface PhqTrendInput {
  score: number;
  assessedAt: string | null;
  severity: string;
}

export interface PhqTrend {
  latest: number | null;
  latestSeverity: Severity | null;
  changeFromFirst: number | null;
  /** `null` = không đổi (khác hẳn `false` = xấu đi). */
  improved: boolean | null;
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
  phq9History: PhqRecord[];
  gad7History: Gad7Record[];
  counts: { moodLogs: number; pendingAlerts: number; activeEnrollments: number };
  safetyPlan: { completionPercent: number; updatedAt: string } | null;
}

export interface TherapistClientRow {
  id: string;
  anonCode: string;
  severity: string | null;
  severityLabel: string | null;
  phq9Score: number | null;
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
  /** Luôn đủ 5 khoá — xem `severityDistribution`. */
  clientSeverity: Record<SeverityKey, number>;
  counselorsNeedingSupervision: number;
}

/* ------------------------------------------------------------------ types */

interface ProfileRecord {
  userId: string;
  age: number | null;
  gender: string | null;
  occupation: string | null;
  status: string;
  phq9Score: number | null;
  severity: string | null;
  lastSessionAt: string | null;
  totalSessions: number;
  anonCode: string;
  assignedCounselorId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface PhqRecord {
  id: string;
  clientId: string;
  score: number;
  severity: string;
  crisis: boolean;
  sessionId: string | null;
  assessedAt: string;
  createdAt: string;
}

interface Gad7Record {
  id: string;
  clientId: string;
  score: number;
  severity: string;
  sessionId: string | null;
  assessedAt: string;
  createdAt: string;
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

    const [phq9History, gad7History, moodCount, pendingAlerts, activeEnrollments, safetyPlan] =
      await Promise.all([
        this.listPhq(clientId, 'desc'),
        this.listGad(clientId, 'desc'),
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
      phq9History,
      gad7History,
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

    const [clientCount, counselorCount, pendingAlerts, highAlerts, clientProfiles] =
      await Promise.all([
        this.countBy(users, and(eq(users.role, 'client'), isNull(users.deletedAt))),
        this.countBy(users, and(eq(users.role, 'therapist'), isNull(users.deletedAt))),
        this.countBy(alerts, and(eq(alerts.status, 'pending'), isNull(alerts.deletedAt))),
        this.countBy(
          alerts,
          and(eq(alerts.status, 'pending'), eq(alerts.severity, 'high'), isNull(alerts.deletedAt)),
        ),
        this.listAllProfiles(),
      ]);

    return {
      totals: { clients: clientCount, counselors: counselorCount },
      alerts: { pending: pendingAlerts, highSeverity: highAlerts },
      sessions: { inRange: sessionsInRange.length, byStatus },
      clientSeverity: severityDistribution(clientProfiles.map((c) => ({ severity: c.severity }))),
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
    phq9History: PhqRecord[];
    gad7History: Gad7Record[];
    sessions: SessionRecord[];
    alerts: AlertRecord[];
    trend: PhqTrend;
  }> {
    const users_ = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(and(eq(users.id, clientId), isNull(users.deletedAt)));
    if (users_.length === 0) throw AppError.notFound('client');

    const [profile, phq9History, gad7History, sessions, alerts_] = await Promise.all([
      this.getProfileByUserId(clientId),
      this.listPhq(clientId, 'asc'),
      this.listGad(clientId, 'asc'),
      this.listSessionsForClient(clientId),
      this.listAlertsForClient(clientId),
    ]);

    return {
      profile,
      phq9History,
      gad7History,
      sessions,
      alerts: alerts_,
      // PHQ-9 đã sort tăng dần ⇒ phần tử đầu là lần đầu, cuối là mới nhất.
      trend: buildPhqTrend(phq9History),
    };
  }

  /** Thống kê quiz cho cohort dashboard. */
  async quizStats(): Promise<{
    total: number;
    completed: number;
    inProgress: number;
    averageScore: number;
  }> {
    const assignments = await this.db
      .select()
      .from(quizAssignments)
      .where(isNull(quizAssignments.deletedAt));

    // Chỉ tính bài có **cả** `score` và `maxScore` — thiếu 1 trong 2 thì tỉ lệ
    // không xác định, đưa vào sẽ kéo sai trung bình.
    const scored = assignments.filter((a) => a.score != null && a.maxScore);
    const averageScore =
      scored.length === 0
        ? 0
        : Math.round(
            scored.reduce((acc, a) => acc + ((a.score ?? 0) / (a.maxScore || 1)) * 100, 0) /
              scored.length,
          );

    return {
      total: assignments.length,
      completed: assignments.filter((a) => a.status === 'completed').length,
      inProgress: assignments.filter((a) => a.status === 'in_progress').length,
      averageScore,
    };
  }

  /**
   * Cohort dashboard: phân bố mức độ + thống kê quiz (supervisor/admin).
   *
   * `clientSeverity` đi qua cùng `severityDistribution` với dashboard
   * supervisor → 5 khoá luôn đủ, kể cả khi nhóm rỗng.
   */
  async cohorts(): Promise<{
    clientSeverity: Record<SeverityKey, number>;
    quiz: { total: number; completed: number; inProgress: number; averageScore: number };
  }> {
    const [profiles, quiz] = await Promise.all([this.listAllProfiles(), this.quizStats()]);
    return {
      clientSeverity: severityDistribution(profiles.map((c) => ({ severity: c.severity }))),
      quiz,
    };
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

  private async listAllProfiles(): Promise<ProfileRecord[]> {
    return this.db.select().from(clientProfiles).where(isNull(clientProfiles.deletedAt));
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

  private async listPhq(clientId: string, direction: 'asc' | 'desc'): Promise<PhqRecord[]> {
    const order =
      direction === 'asc' ? asc(phq9Assessments.assessedAt) : desc(phq9Assessments.assessedAt);
    return this.db
      .select()
      .from(phq9Assessments)
      .where(and(eq(phq9Assessments.clientId, clientId), isNull(phq9Assessments.deletedAt)))
      .orderBy(order);
  }

  private async listGad(clientId: string, direction: 'asc' | 'desc'): Promise<Gad7Record[]> {
    const order =
      direction === 'asc' ? asc(gad7Assessments.assessedAt) : desc(gad7Assessments.assessedAt);
    return this.db
      .select()
      .from(gad7Assessments)
      .where(and(eq(gad7Assessments.clientId, clientId), isNull(gad7Assessments.deletedAt)))
      .orderBy(order);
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

/**
 * Phân bố 5 mức độ — **luôn đủ 5 khoá** (kể cả 0) vì FE vẽ biểu đồ 5 cột.
 *
 * Severity `null` hoặc ngoài danh sách (ghi tay vào DB) bị **bỏ qua** — không
 * tạo key mới, nếu không biểu đồ lệch.
 */
export function severityDistribution(
  rows: Array<{ severity: string | null }>,
): Record<SeverityKey, number> {
  const out = Object.fromEntries(SEVERITY_KEYS.map((k) => [k, 0])) as Record<SeverityKey, number>;
  for (const row of rows) {
    const key = row.severity as SeverityKey | null;
    if (key && key in out) out[key] += 1;
  }
  return out;
}

/**
 * Xu hướng PHQ-9 so với lần đầu.
 *
 * @param phq - **phải sort tăng dần theo `assessedAt`**; hàm tin phần tử đầu là
 *   lần đầu và phần tử cuối là mới nhất.
 *
 * `improved = null` khi điểm **không đổi** — phân biệt với `false` (xấu đi).
 * Trả `false` cho case không đổi sẽ khiến biểu đồ vẽ mũi tên đi xuống oan.
 */
export function buildPhqTrend(phq: PhqTrendInput[]): PhqTrend {
  if (phq.length === 0) {
    return { latest: null, latestSeverity: null, changeFromFirst: null, improved: null };
  }
  const first = phq[0]!;
  const latest = phq[phq.length - 1]!;
  const change = latest.score - first.score;
  return {
    latest: latest.score,
    latestSeverity: latest.severity as Severity,
    changeFromFirst: change,
    // Điểm giảm = triệu chứng giảm. Âm = tốt hơn.
    improved: change < 0 ? true : change > 0 ? false : null,
  };
}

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
    severity: row.severity,
    // Severity lạ (ghi tay trong DB) thì trả nguyên, không crash.
    severityLabel: row.severity
      ? (SEVERITY_LABEL_VI[row.severity as Severity] ?? row.severity)
      : null,
    phq9Score: row.phq9Score,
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
