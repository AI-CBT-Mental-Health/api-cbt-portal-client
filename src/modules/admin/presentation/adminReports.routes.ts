/**
 * Admin Reports module — analytics aggregate cho admin/supervisor.
 *
 * Endpoint tổng hợp các chỉ số cho trang `/admin/reports` và
 * `/supervisor/reports` (supervisor dùng chung payload mở rộng):
 *   - KPIs (admin): tổng users, tăng trưởng 6 tháng, crisis alerts 30 ngày.
 *   - KPIs (supervisor, Phase 7): totalSessions30d, avgSessionDurationMin,
 *     homeworkCompletionPct.
 *   - growth6m: số user mới theo tháng (6 tháng gần nhất) — admin.
 *   - weeklySessions: số phiên theo ngày trong tuần T2-CN — supervisor.
 *   - curriculumCompletion: tỉ lệ hoàn thành theo curriculum.
 *
 * Không tạo bảng mới — tính trực tiếp từ `users`, `alerts`,
 * `enrollments`, `treatment_curricula`, `therapy_sessions`, `handout_submissions`.
 * Logic ở controller là pure aggregate SQL (COUNT/SUM/AVG/GROUP BY) nên safe với
 * dữ liệu rỗng.
 *
 * ## Vì sao phần lớn vẫn là raw SQL
 *
 * 5 aggregate dùng `ROW_NUMBER() OVER (PARTITION BY client_id …)` và
 * `DATEPART(WEEKDAY, …)` — query builder Drizzle MSSQL **không có** API window
 * function (chỉ `top()` / `offset()`), nên dù builder cũng phải nhúng raw SQL.
 * Giữ nguyên câu SQL gốc là lựa chọn ít rủi ro nhất: chỉ cần đảm bảo thứ tự
 * tham số khớp tuyệt đối.
 *
 * Phần nào **không** cần window function (total users, growth %, crisis alerts,
 * monthly growth) thì dùng query builder — không phải nối chuỗi SQL thủ công,
 * không sợ sai tham số.
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `repo.createQueryBuilder().getCount()` | `db.select({ n: count() }).from(…)` |
 * | `SUM(CASE WHEN … THEN 1 ELSE 0 END)` | `sql<number>\`sum(case … else 0 end)\`` |
 * | `repo.manager.query(sql, [p])` | `db.execute(sql\`…\`)` + `rawRows(result)` |
 * | raw SQL trả mọi số dạng **string** | `Number(...)` ở mọi call-site |
 */
import { Router } from 'express';
import { and, count, eq, gte, isNull, lte, sql as rawSql } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
// Chỉ import bảng dùng cho **query builder**; các aggregate raw SQL tự viết
// tên bảng trong chuỗi SQL.
import { alerts, users } from '../../../database/drizzle/schema.js';
import { rawRows } from '../../../database/drizzle/mssqlResult.js';
import { asyncHandler } from '../../../core/http/validate.js';
import { cachedRead } from '../../../core/cache/index.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';

/** Cửa sổ KPI "trong 30 ngày gần nhất" cho supervisor. */
const SUPERVISOR_WINDOW_DAYS = 30;

/** Nhãn ngày trong tuần — Monday → Sunday, label tiếng Việt T2 → CN. */
const WEEKDAY_ORDER: ReadonlyArray<{ day: string; label: string; weekday: number }> = [
  { day: 'T2', label: 'T2', weekday: 1 },
  { day: 'T3', label: 'T3', weekday: 2 },
  { day: 'T4', label: 'T4', weekday: 3 },
  { day: 'T5', label: 'T5', weekday: 4 },
  { day: 'T6', label: 'T6', weekday: 5 },
  { day: 'T7', label: 'T7', weekday: 6 },
  { day: 'CN', label: 'CN', weekday: 7 },
];

/** Shape row aggregate session trong cửa sổ supervisor. */
interface SessionAggRow {
  total: number | string;
  avg_duration: number | string | null;
}

/** Shape row aggregate homework. */
interface HomeworkAggRow {
  total: number | string;
  done: number | string | null;
}

/** Shape row curriculum completion. */
interface CurriculumRow {
  curriculum_id: string;
  curriculum_name: string;
  enrolled: number | string;
  completed: number | string | null;
}

/** 0h00 (ISO) của tuần chứa `now`, Monday-first. */
function weekStartIso(now: Date): string {
  const weekStart = new Date(now);
  const dayOfWeek = weekStart.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  weekStart.setDate(weekStart.getDate() - daysSinceMonday);
  weekStart.setHours(0, 0, 0, 0);
  return weekStart.toISOString();
}

/** 0h00 (ISO) của tuần kế tiếp — exclusive upper bound của tuần hiện tại. */
function weekEndIso(now: Date): string {
  const weekEnd = new Date(weekStartIso(now));
  weekEnd.setDate(weekEnd.getDate() + 7);
  return weekEnd.toISOString();
}

export function createAdminReportsRouter(db: Db): Router {
  const router = Router();

  /**
   * GET /api/v1/admin/reports/analytics — tổng hợp analytics cho admin/supervisor.
   *
   * Toàn bộ aggregate chạy song song qua `Promise.all`. Trả về các section
   * rỗng (count=0, mảng []) khi thiếu data — FE xử lý empty case.
   *
   * Phase 7 (mở rộng): thêm `weeklySessions` và 3 KPI supervisor-only
   * (`totalSessions30d`, `avgSessionDurationMin`, `homeworkCompletionPct`),
   * cùng `avgImprovement` trong `curriculumCompletion`.
   * AdminReportsPage chỉ đọc phần cũ — supervisor-specific field là superset
   * không break compatibility.
   */
  router.get(
    '/analytics',
    requireAuth,
    roleGuard('admin', 'supervisor'),
    asyncHandler(async (req, res) => {
      const { data } = await cachedRead(
        `v1:reports:${req.user!.role}:${req.user!.id}:analytics`,
        async () => {
          const now = new Date();

          // Mốc thời gian dùng chung cho các aggregate.
          const sixMonthsAgo = new Date(now);
          sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
          const twelveMonthsAgo = new Date(now);
          twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);
          const thirtyDaysAgo = new Date(now);
          thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
          const supervisorWindowStart = new Date(
            now.getTime() - SUPERVISOR_WINDOW_DAYS * 24 * 60 * 60 * 1000,
          );

          const [
            totalUsersRows,
            recentUserRows,
            previousUserRows,
            crisisAlertRows,
            monthlyRaw,
            curriculumRows,
            sessionAgg,
            weeklyRaw,
            homeworkAgg,
          ] = await Promise.all([
            // 1. KPI: tổng user (chưa soft-delete).
            db.select({ n: count() }).from(users).where(isNull(users.deletedAt)),

            // 2a. Growth: user tạo trong 6 tháng gần nhất.
            db
              .select({ n: count() })
              .from(users)
              .where(
                and(isNull(users.deletedAt), gte(users.createdAt, sixMonthsAgo.toISOString())),
              ),

            // 2b. Growth: user tạo trong 6 tháng liền trước đó.
            db
              .select({ n: count() })
              .from(users)
              .where(
                and(
                  isNull(users.deletedAt),
                  gte(users.createdAt, twelveMonthsAgo.toISOString()),
                  lte(users.createdAt, sixMonthsAgo.toISOString()),
                ),
              ),

            // 3. Crisis alerts 30 ngày: severity='high' AND created_at >= now - 30 days.
            db
              .select({ n: count() })
              .from(alerts)
              .where(
                and(
                  eq(alerts.severity, 'high'),
                  gte(alerts.createdAt, thirtyDaysAgo.toISOString()),
                  isNull(alerts.deletedAt),
                ),
              ),

            // 4. Growth 6 tháng: COUNT(*) theo từng tháng trong 6 tháng gần nhất.
            //    Caller tự đệm đủ 6 entry (kể cả tháng không có user mới, value=0) —
            //    biểu đồ FE cần đủ 6 điểm để vẽ ruler axis liên tục.
            db.execute(rawSql`
          SELECT YEAR(created_at) AS y, MONTH(created_at) AS m, COUNT(*) AS value
          FROM users
          WHERE created_at >= ${sixMonthsAgo.toISOString()} AND deleted_at IS NULL
          GROUP BY YEAR(created_at), MONTH(created_at)`),

            // 5. Curriculum completion: GROUP BY curriculum, đếm enrolled + completed.
            //    Lưu ý: bảng `enrollments` KHÔNG có cột completed_at —
            //    completed = status='completed'.
            db.execute(rawSql`
          SELECT
              c.id          AS curriculum_id,
              c.title       AS curriculum_name,
              COUNT(e.id)   AS enrolled,
              SUM(CASE WHEN e.status = 'completed' THEN 1 ELSE 0 END) AS completed
           FROM treatment_curricula c
           LEFT JOIN enrollments e
             ON e.curriculum_id = c.id
             AND e.deleted_at IS NULL
           WHERE c.deleted_at IS NULL
           GROUP BY c.id, c.title
           ORDER BY c.title ASC`),

            // 6. totalSessions30d + avgSessionDurationMin.
            db.execute(rawSql`
          SELECT
              COUNT(*)                       AS total,
              AVG(CAST(duration_min AS FLOAT)) AS avg_duration
           FROM therapy_sessions
           WHERE scheduled_at >= ${supervisorWindowStart.toISOString()}
             AND deleted_at IS NULL`),

            // 7. weeklySessions: COUNT(*) GROUP BY DATEPART(WEEKDAY, scheduled_at)
            //    trong tuần hiện tại (Monday → Sunday).
            db.execute(rawSql`
          SELECT DATEPART(WEEKDAY, scheduled_at) AS weekday, COUNT(*) AS value
           FROM therapy_sessions
           WHERE scheduled_at >= ${weekStartIso(now)} AND scheduled_at < ${weekEndIso(now)}
             AND deleted_at IS NULL
           GROUP BY DATEPART(WEEKDAY, scheduled_at)`),

            // 8. homeworkCompletionPct: tỉ lệ handout_submissions có status
            //    'submitted' hoặc 'reviewed' trong 30 ngày gần nhất. Dựa trên
            //    `updated_at` làm proxy thời điểm hoàn thành (soft-update timestamp).
            db.execute(rawSql`
          SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN status IN ('submitted', 'reviewed') THEN 1 ELSE 0 END) AS done
           FROM handout_submissions
           WHERE updated_at >= ${supervisorWindowStart.toISOString()} AND deleted_at IS NULL`),
          ]);

          // ── 1–3: KPI đơn giản ──────────────────────────────────────────────
          const totalUsers = Number(totalUsersRows[0]?.n ?? 0);
          const crisisAlerts30d = Number(crisisAlertRows[0]?.n ?? 0);

          const recentCount = Number(recentUserRows[0]?.n ?? 0);
          const previousCount = Number(previousUserRows[0]?.n ?? 0);
          // Nếu previous = 0 mà recent > 0 → trả 100. Nếu cả 2 = 0 → trả 0.
          const growthPct6m =
            previousCount === 0
              ? recentCount > 0
                ? 100
                : 0
              : Math.round(((recentCount - previousCount) / previousCount) * 100);

          // ── 4: growth6m (đệm đủ 6 tháng) ────────────────────────────────────
          const monthValueMap = new Map<string, number>();
          for (const row of rawRows<{ y: number; m: number; value: number | string }>(monthlyRaw)) {
            const mNum = Number(row.m);
            const key = `${String(row.y)}-${String(mNum).padStart(2, '0')}`;
            monthValueMap.set(key, Number(row.value));
          }

          const MONTH_LABELS = [
            'T1',
            'T2',
            'T3',
            'T4',
            'T5',
            'T6',
            'T7',
            'T8',
            'T9',
            'T10',
            'T11',
            'T12',
          ];
          const growth6m: Array<{ month: string; value: number }> = [];
          for (let i = 5; i >= 0; i--) {
            const d = new Date(now);
            d.setMonth(d.getMonth() - i);
            d.setDate(1);
            d.setHours(0, 0, 0, 0);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            growth6m.push({
              month: MONTH_LABELS[d.getMonth()] ?? `T${d.getMonth() + 1}`,
              value: monthValueMap.get(key) ?? 0,
            });
          }

          // ── 5: curriculumCompletion ──────────────────────────────────────────
          const curriculumCompletion = rawRows<CurriculumRow>(curriculumRows).map((row) => {
            const enrolled = Number(row.enrolled);
            const completed = Number(row.completed ?? 0);
            const rate = enrolled > 0 ? Math.round((completed / enrolled) * 100) : 0;
            return {
              curriculumId: row.curriculum_id,
              curriculumName: row.curriculum_name,
              enrolled,
              completed,
              rate,
            };
          });

          // ── 6: weeklySessions ────────────────────────────────────────────────
          // Map SQL SERVER DATEPART WEEKDAY (default: 1=Sun, 7=Sat) về Monday-first
          // (1=Mon). Phụ thuộc `@@DATEFIRST`; đa số cài mặc định US English = 7.
          // Công thức: sqlWd 1 (Sun) → 7; 2 (Mon) → 1; …; 7 (Sat) → 6.
          const weekdayValueMap = new Map<number, number>();
          for (const row of rawRows<{ weekday: number; value: number | string }>(weeklyRaw)) {
            const sqlWd = Number(row.weekday);
            const mondayFirstWd = sqlWd === 1 ? 7 : sqlWd - 1;
            weekdayValueMap.set(mondayFirstWd, Number(row.value));
          }

          const weeklySessions: Array<{ day: string; label: string; value: number }> =
            WEEKDAY_ORDER.map((w) => ({
              day: w.day,
              label: w.label,
              value: weekdayValueMap.get(w.weekday) ?? 0,
            }));

          // ── 7: totalSessions30d + avgSessionDurationMin ──────────────────────
          const sessionAggRow = rawRows<SessionAggRow>(sessionAgg)[0];
          const totalSessions30d = Number(sessionAggRow?.total ?? 0);
          const avgDurationRaw = Number(sessionAggRow?.avg_duration ?? 0);
          const avgSessionDurationMin = Number.isFinite(avgDurationRaw)
            ? Math.round(avgDurationRaw)
            : 0;

          // ── 8: homeworkCompletionPct ─────────────────────────────────────────
          const homeworkRow = rawRows<HomeworkAggRow>(homeworkAgg)[0];
          const homeworkTotal = Number(homeworkRow?.total ?? 0);
          const homeworkDone = Number(homeworkRow?.done ?? 0);
          const homeworkCompletionPct =
            homeworkTotal === 0 ? 0 : Math.round((homeworkDone / homeworkTotal) * 100);

          return {
            kpis: {
              totalUsers,
              growthPct6m,
              crisisAlerts30d,
              totalSessions30d,
              avgSessionDurationMin,
              homeworkCompletionPct,
            },
            growth6m,
            weeklySessions,
            curriculumCompletion,
          };
        },
        30,
      );
      res.json(data);
    }),
  );

  return router;
}
