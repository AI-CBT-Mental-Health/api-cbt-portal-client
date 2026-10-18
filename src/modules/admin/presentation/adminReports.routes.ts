/**
 * Admin Reports module — analytics aggregate cho admin/supervisor.
 *
 * Endpoint tổng hợp các chỉ số cho trang `/admin/reports`:
 *   - KPIs: tổng users, tăng trưởng 6 tháng, crisis alerts 30 ngày, PHQ-9 trung bình.
 *   - growth6m: số user mới theo tháng (6 tháng gần nhất).
 *   - phq9Distribution: phân bố điểm PHQ-9 theo 5 band chuẩn Provider Guide.
 *   - curriculumCompletion: tỉ lệ hoàn thành theo curriculum.
 *
 * Không tạo bảng mới — tính trực tiếp từ `users`, `alerts`, `phq9_assessments`,
 * `enrollments`, `treatment_curricula`. Logic ở controller là pure aggregate
 * SQL (COUNT/SUM/AVG/GROUP BY) nên safe với dữ liệu rỗng.
 */
import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import {
  Alert,
  Enrollment,
  Phq9Assessment,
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

export function createAdminReportsRouter(dataSource: DataSource): Router {
  const router = Router();
  const userRepo = dataSource.getRepository(User);
  const alertRepo = dataSource.getRepository(Alert);
  const phqRepo = dataSource.getRepository(Phq9Assessment);
  const enrollmentRepo = dataSource.getRepository(Enrollment);

  /**
   * GET /api/v1/admin/reports/analytics — tổng hợp analytics cho admin.
   *
   * Toàn bộ aggregate chạy song song qua Promise.all. Trả về các section
   * rỗng (count=0, mảng []) khi thiếu data — FE xử lý empty case.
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
         WHERE created_at >= :since AND deleted_at IS NULL
         GROUP BY YEAR(created_at), MONTH(created_at)`,
        { since: sixMonthsAgo },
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
        };
      });

      res.json({
        kpis: {
          totalUsers,
          growthPct6m,
          crisisAlerts30d,
          phq9ImprovementAvg,
        },
        growth6m,
        phq9Distribution,
        curriculumCompletion,
      });
    }),
  );

  return router;
}
