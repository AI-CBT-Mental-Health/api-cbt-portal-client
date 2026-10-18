/**
 * Admin Reports module — analytics aggregate cho admin/supervisor.
 *
 * Endpoint tổng hợp các chỉ số cho trang `/admin/reports` và
 * `/supervisor/reports` (supervisor dùng chung payload mở rộng):
 *   - KPIs (admin): tổng users, tăng trưởng 6 tháng, crisis alerts 30 ngày, PHQ-9 TB.
 *   - KPIs (supervisor, Phase 7): totalSessions30d, avgSessionDurationMin,
 *     homeworkCompletionPct, phq9ImprovementPct.
 *   - growth6m: số user mới theo tháng (6 tháng gần nhất) — admin.
 *   - weeklySessions: số phiên theo ngày trong tuần T2-CN — supervisor.
 *   - phq9Distribution: phân bố điểm PHQ-9 theo 5 band chuẩn Provider Guide.
 *   - curriculumCompletion: tỉ lệ hoàn thành + avgImprovement theo curriculum.
 *
 * Không tạo bảng mới — tính trực tiếp từ `users`, `alerts`, `phq9_assessments`,
 * `enrollments`, `treatment_curricula`, `therapy_sessions`, `handout_submissions`.
 * Logic ở controller là pure aggregate SQL (COUNT/SUM/AVG/GROUP BY) nên safe với
 * dữ liệu rỗng.
 */
import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import {
  Alert,
  Enrollment,
  HandoutSubmission,
  Phq9Assessment,
  TherapySession,
  User,
} from '../../../database/entities/index.js';

/** Khoảng PHQ-9 — chuẩn Provider Guide p.59 (PHQ9_BANDS trong config/constants.ts). */
const PHQ9_BUCKETS = [
  { key: '0-4', min: 0, max: 4, label: '0–4 (minimal)' },
  { key: '5-9', min: 5, max: 9, label: '5–9 (mild)' },
  { key: '10-14', min: 10, max: 14, label: '10–14 (moderate)' },
  { key: '15-19', min: 15, max: 19, label: '15–19 (mod-severe)' },
  { key: '20-27', min: 20, max: 27, label: '20–27 (severe)' },
] as const;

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

export function createAdminReportsRouter(dataSource: DataSource): Router {
  const router = Router();
  const userRepo = dataSource.getRepository(User);
  const alertRepo = dataSource.getRepository(Alert);
  const phqRepo = dataSource.getRepository(Phq9Assessment);
  const enrollmentRepo = dataSource.getRepository(Enrollment);
  const sessionRepo = dataSource.getRepository(TherapySession);
  const handoutRepo = dataSource.getRepository(HandoutSubmission);

  /**
   * GET /api/v1/admin/reports/analytics — tổng hợp analytics cho admin/supervisor.
   *
   * Toàn bộ aggregate chạy song song qua Promise.all. Trả về các section
   * rỗng (count=0, mảng []) khi thiếu data — FE xử lý empty case.
   *
   * Phase 7 (mở rộng): thêm `weeklySessions` và 4 KPI supervisor-only
   * (`totalSessions30d`, `avgSessionDurationMin`, `homeworkCompletionPct`,
   * `phq9ImprovementPct`), cùng `avgImprovement` trong `curriculumCompletion`.
   * AdminReportsPage chỉ đọc phần cũ — supervisor-specific field là superset
   * không break compatibility.
   */
  router.get(
    '/analytics',
    requireAuth,
    roleGuard('admin', 'supervisor'),
    asyncHandler(async (_req, res) => {
      const now = new Date();

      // 1. KPI: tổng user (chưa soft-delete).
      const totalUsers = await userRepo
        .createQueryBuilder('u')
        .where('u.deleted_at IS NULL')
        .getCount();

      // 2. Growth % 6 tháng gần nhất vs 6 tháng trước đó.
      //    - "recent" = created_at trong 6 tháng gần nhất (today - 6 months).
      //    - "previous" = 6 tháng liền trước đó (recent - 6 months → today - 12 months).
      //    Nếu previous = 0 mà recent > 0 → trả 100. Nếu cả 2 = 0 → trả 0.
      const sixMonthsAgo = new Date(now);
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
      const twelveMonthsAgo = new Date(now);
      twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);

      const growthRows = (await userRepo
        .createQueryBuilder('u')
        .select(
          `SUM(CASE WHEN u.created_at >= :sixMonthsAgo THEN 1 ELSE 0 END)`,
          'recent',
        )
        .addSelect(
          `SUM(CASE WHEN u.created_at >= :twelveMonthsAgo AND u.created_at < :sixMonthsAgo THEN 1 ELSE 0 END)`,
          'previous',
        )
        .where('u.deleted_at IS NULL')
        .setParameters({ sixMonthsAgo, twelveMonthsAgo })
        .getRawOne()) as unknown as { recent: string | null; previous: string | null } | undefined;

      const recentCount = Number(growthRows?.recent ?? 0);
      const previousCount = Number(growthRows?.previous ?? 0);
      const growthPct6m =
        previousCount === 0
          ? recentCount > 0
            ? 100
            : 0
          : Math.round(((recentCount - previousCount) / previousCount) * 100);

      // 3. Crisis alerts 30 ngày: severity='high' AND created_at >= now - 30 days.
      const thirtyDaysAgo = new Date(now);
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const crisisAlerts30d = await alertRepo
        .createQueryBuilder('a')
        .where('a.severity = :severity', { severity: 'high' })
        .andWhere('a.created_at >= :since', { since: thirtyDaysAgo })
        .getCount();

      // 4. PHQ-9 cải thiện trung bình: cải thiện = (điểm đầu - điểm cuối) theo client.
      //    Lấy theo từng client: so sánh assessment sớm nhất vs muộn nhất.
      //    Trả về giá trị dương = mức cải thiện. average = round(sum/count).
      const phqImprovementRows = (await phqRepo.manager.query(
        `WITH ranked AS (
          SELECT client_id, score, assessed_at,
            ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY assessed_at ASC)  AS rn_first,
            ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY assessed_at DESC) AS rn_last
          FROM phq9_assessments
        )
        SELECT first.client_id,
          (first.score - last.score) AS improvement
        FROM ranked first
        JOIN ranked last ON first.client_id = last.client_id
        WHERE first.rn_first = 1 AND last.rn_last = 1
          AND first.client_id != last.client_id`,
      )) as unknown as Array<{ client_id: string; improvement: number | string }>;

      let phq9ImprovementAvg = 0;
      if (phqImprovementRows.length > 0) {
        const total = phqImprovementRows.reduce((sum, row) => {
          const v = Number(row.improvement);
          return sum + (Number.isFinite(v) ? v : 0);
        }, 0);
        phq9ImprovementAvg = Math.round((total / phqImprovementRows.length) * 10) / 10;
      }

      // 5. Growth 6 tháng: COUNT(*) theo từng tháng trong 6 tháng gần nhất.
      //    Trả về đủ 6 entry, kể cả tháng không có user mới (value=0) — biểu đồ
      //    FE cần đủ 6 điểm để vẽ ruler axis liên tục.
      const monthlyRaw = (await userRepo.manager.query(
        `SELECT YEAR(created_at) AS y, MONTH(created_at) AS m, COUNT(*) AS value
         FROM users
         WHERE created_at >= @0 AND deleted_at IS NULL
         GROUP BY YEAR(created_at), MONTH(created_at)`,
        [sixMonthsAgo],
      )) as unknown as Array<{ y: number; m: number; value: number | string }>;

      const monthValueMap = new Map<string, number>();
      for (const row of monthlyRaw) {
        const mNum = Number(row.m);
        const key = `${String(row.y)}-${String(mNum).padStart(2, '0')}`;
        monthValueMap.set(key, Number(row.value));
      }

      const MONTH_LABELS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12'];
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

      // 6. PHQ-9 distribution: lấy assessment mới nhất của mỗi client rồi bucket.
      //    CTE ranked giúp chọn rn=1 theo assessed_at DESC.
      const latestScores = (await phqRepo.manager.query(
        `WITH ranked AS (
          SELECT client_id, score,
            ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY assessed_at DESC) AS rn
          FROM phq9_assessments
        )
        SELECT score FROM ranked WHERE rn = 1`,
      )) as unknown as Array<{ score: number | string }>;

      const totalAssessments = latestScores.length;
      const phq9Distribution = PHQ9_BUCKETS.map((bucket) => {
        const count = latestScores.filter((row) => {
          const s = Number(row.score);
          return Number.isFinite(s) && s >= bucket.min && s <= bucket.max;
        }).length;
        const percent =
          totalAssessments === 0
            ? 0
            : Math.round((count / totalAssessments) * 100);
        return { bucket: bucket.label, count, percent };
      });

      // 7. Curriculum completion: GROUP BY curriculum, đếm enrolled + completed.
      //    Lưu ý: bảng `enrollments` KHÔNG có cột completed_at — completed = status='completed'.
      //    Phase 7: thêm `avgImprovement` (PHQ-9 cải thiện TB theo curriculum) — tính
      //    trung bình % cải thiện của các client thuộc curriculum đó.
      const curriculumRows = (await enrollmentRepo.manager.query(
        `SELECT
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
         ORDER BY c.title ASC`,
      )) as unknown as Array<{
        curriculum_id: string;
        curriculum_name: string;
        enrolled: number | string;
        completed: number | string;
      }>;

      // Phase 7: avgImprovement theo curriculum. Tính trên các client có enrollment
      // cho curriculum đó VÀ có >= 2 PHQ-9 assessment (đủ first/last). Dùng chung
      // pattern với `computePhq9ImprovementPct` trong `adminSessions.routes.ts` —
      // `(first_score - last_score) / first_score * 100`, lấy trung bình cộng.
      // Trả về 0 nếu curriculum không có client nào đủ điều kiện (safe với empty data).
      const curriculumImprovementMap = new Map<string, number>();
      const curriculumClientRows = (await enrollmentRepo.manager.query(
        `SELECT DISTINCT curriculum_id, client_id
         FROM enrollments
         WHERE deleted_at IS NULL`,
      )) as unknown as Array<{ curriculum_id: string; client_id: string }>;

      const curriculumClientsByCid = new Map<string, string[]>();
      for (const row of curriculumClientRows) {
        const list = curriculumClientsByCid.get(row.curriculum_id) ?? [];
        list.push(row.client_id);
        curriculumClientsByCid.set(row.curriculum_id, list);
      }

      for (const [cid, clientIds] of curriculumClientsByCid.entries()) {
        if (clientIds.length === 0) {
          curriculumImprovementMap.set(cid, 0);
          continue;
        }
        const improvements = (await phqRepo.manager.query(
          `WITH ranked AS (
            SELECT client_id, score, assessed_at,
              ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY assessed_at ASC)  AS rn_first,
              ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY assessed_at DESC) AS rn_last
            FROM phq9_assessments
            WHERE client_id IN (${clientIds.map((_, i) => `@${i}`).join(',')})
          )
          SELECT first.client_id,
            CAST(first.score AS FLOAT) AS first_score,
            CAST(last.score AS FLOAT)  AS last_score
          FROM ranked first
          JOIN ranked last ON first.client_id = last.client_id
          WHERE first.rn_first = 1 AND last.rn_last = 1
            AND first.client_id = last.client_id
            AND first.score > 0`,
          clientIds,
        )) as unknown as Array<{
          client_id: string;
          first_score: number;
          last_score: number;
        }>;

        let totalPct = 0;
        let counted = 0;
        for (const row of improvements) {
          const improvementPct = ((row.first_score - row.last_score) / row.first_score) * 100;
          if (Number.isFinite(improvementPct)) {
            totalPct += improvementPct;
            counted += 1;
          }
        }
        curriculumImprovementMap.set(
          cid,
          counted > 0 ? Math.round(totalPct / counted) : 0,
        );
      }

      const curriculumCompletion = curriculumRows.map((row) => {
        const enrolled = Number(row.enrolled);
        const completed = Number(row.completed);
        const rate = enrolled === 0 ? 0 : Math.round((completed / enrolled) * 100);
        return {
          curriculumId: row.curriculum_id,
          curriculumName: row.curriculum_name,
          enrolled,
          completed,
          rate,
          avgImprovement: curriculumImprovementMap.get(row.curriculum_id) ?? 0,
        };
      });

      // 8. Supervisor-specific KPIs (Phase 7).
      const supervisorWindowStart = new Date(
        now.getTime() - SUPERVISOR_WINDOW_DAYS * 24 * 60 * 60 * 1000,
      );

      // 8a. totalSessions30d + avgSessionDurationMin: đếm & tính TB trên therapy_sessions
      //     có scheduled_at trong 30 ngày gần nhất (không tính soft-delete).
      const sessionAggRows = (await sessionRepo.manager.query(
        `SELECT
            COUNT(*)                    AS total,
            AVG(CAST(duration_min AS FLOAT)) AS avg_duration
         FROM therapy_sessions
         WHERE scheduled_at >= @0
           AND deleted_at IS NULL`,
        [supervisorWindowStart],
      )) as unknown as Array<{ total: number | string; avg_duration: number | string | null }>;
      const totalSessions30d = Number(sessionAggRows[0]?.total ?? 0);
      const avgDurationRaw = Number(sessionAggRows[0]?.avg_duration ?? 0);
      const avgSessionDurationMin = Number.isFinite(avgDurationRaw)
        ? Math.round(avgDurationRaw)
        : 0;

      // 8b. weeklySessions: COUNT(*) GROUP BY DATEPART(WEEKDAY, scheduled_at) trong
      //     7 ngày gần nhất (Mon-Sun của tuần hiện tại). Trả đủ 7 day kể cả value=0 —
      //     FE cần đủ 7 điểm để vẽ ruler axis không gãy.
      const weekStart = new Date(now);
      const dayOfWeek = weekStart.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
      const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      weekStart.setDate(weekStart.getDate() - daysSinceMonday);
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 7);

      const weeklyRaw = (await sessionRepo.manager.query(
        `SELECT DATEPART(WEEKDAY, scheduled_at) AS weekday, COUNT(*) AS value
         FROM therapy_sessions
         WHERE scheduled_at >= @0 AND scheduled_at < @1
           AND deleted_at IS NULL
         GROUP BY DATEPART(WEEKDAY, scheduled_at)`,
        [weekStart, weekEnd],
      )) as unknown as Array<{ weekday: number; value: number | string }>;

      // Map SQL SERVER DATEPART WEEKDAY (default: 1=Sun, 7=Sat) về Monday-first (1=Mon).
      // Lưu ý: phụ thuộc @@DATEFIRST; đa số cài mặc định US English = 7 (Sun=1).
      // Ta chuyển weekday SQL → 1..7 Monday-first bằng công thức:
      //   sqlWeekday 1 (Sun) → 7; 2 (Mon) → 1; 3 (Tue) → 2; ...; 7 (Sat) → 6.
      const weekdayValueMap = new Map<number, number>();
      for (const row of weeklyRaw) {
        const sqlWd = Number(row.weekday);
        const mondayFirstWd = sqlWd === 1 ? 7 : sqlWd - 1;
        weekdayValueMap.set(mondayFirstWd, Number(row.value));
      }

      const weeklySessions: Array<{ day: string; label: string; value: number }> = WEEKDAY_ORDER.map(
        (w) => ({
          day: w.day,
          label: w.label,
          value: weekdayValueMap.get(w.weekday) ?? 0,
        }),
      );

      // 8c. homeworkCompletionPct: tỉ lệ handout_submissions có status='submitted'
      //     hoặc 'reviewed' trong 30 ngày gần nhất. Dựa trên `updated_at` làm proxy
      //     thời điểm hoàn thành (soft-update timestamp). Nếu không có bản ghi nào
      //     trong window → trả 0.
      const homeworkRows = (await handoutRepo.manager.query(
        `SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN status IN ('submitted', 'reviewed') THEN 1 ELSE 0 END) AS done
         FROM handout_submissions
         WHERE updated_at >= @0 AND deleted_at IS NULL`,
        [supervisorWindowStart],
      )) as unknown as Array<{ total: number | string; done: number | string | null }>;
      const homeworkTotal = Number(homeworkRows[0]?.total ?? 0);
      const homeworkDone = Number(homeworkRows[0]?.done ?? 0);
      const homeworkCompletionPct =
        homeworkTotal === 0 ? 0 : Math.round((homeworkDone / homeworkTotal) * 100);

      // 8d. phq9ImprovementPct: trung bình % cải thiện trên tất cả client có
      //     >= 2 assessment (không giới hạn thời gian — đo lường lâm sàng dài hạn).
      //     Pattern giống `computePhq9ImprovementPct` trong adminSessions.routes.ts.
      const phqImprovementPctRows = (await phqRepo.manager.query(
        `WITH ranked AS (
          SELECT client_id, score, assessed_at,
            ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY assessed_at ASC)  AS rn_first,
            ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY assessed_at DESC) AS rn_last
          FROM phq9_assessments
        )
        SELECT first.client_id,
          CAST(first.score AS FLOAT) AS first_score,
          CAST(last.score  AS FLOAT) AS last_score
        FROM ranked first
        JOIN ranked last ON first.client_id = last.client_id
        WHERE first.rn_first = 1 AND last.rn_last = 1
          AND first.client_id = last.client_id
          AND first.score > 0`,
      )) as unknown as Array<{
        client_id: string;
        first_score: number;
        last_score: number;
      }>;

      let phqImprovementPctTotal = 0;
      let phqImprovementPctCount = 0;
      for (const row of phqImprovementPctRows) {
        const pct = ((row.first_score - row.last_score) / row.first_score) * 100;
        if (Number.isFinite(pct)) {
          phqImprovementPctTotal += pct;
          phqImprovementPctCount += 1;
        }
      }
      const phq9ImprovementPct =
        phqImprovementPctCount === 0
          ? 0
          : Math.round(phqImprovementPctTotal / phqImprovementPctCount);

      res.json({
        kpis: {
          // Admin (giữ nguyên — AdminReportsPage không đổi)
          totalUsers,
          growthPct6m,
          crisisAlerts30d,
          phq9ImprovementAvg,
          // Supervisor (Phase 7 — superset, không break AdminReportsPage)
          totalSessions30d,
          avgSessionDurationMin,
          homeworkCompletionPct,
          phq9ImprovementPct,
        },
        growth6m,
        weeklySessions,
        phq9Distribution,
        curriculumCompletion,
      });
    }),
  );

  return router;
}