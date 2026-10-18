/**
 * Admin module — thong ke va danh sach phiên dieu tri.
 *
 * Endpoint duy nhat: `GET /admin/sessions/stats` tra ve
 *  - `kpis`: chi so tong quan trong 30 ngay gan nhat (tong so phien, so phien
 *    hoan thanh, ty le hoan thanh %, phan tram cai thien PHQ-9 trung binh).
 *  - `sessions`: 100 phien moi nhat kem thong tin client, counselor,
 *    curriculum, trang thai.
 *
 * Truoc day `AdminSessionsPage` o FE chi co 6 phien ghi cung trong component
 * nen admin khong the nao theo doi hoat dong that cua phong kham. Endpoint
 * nay thay the bang nguon du lieu that tu bang `therapy_sessions`.
 *
 * Role: chi admin + supervisor moi xem duoc (therapist khong duoc xem
 * nguyen batch vi ly do privacy).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import {
  Phq9Assessment,
  TherapySession,
  TreatmentCurriculum,
  User,
} from '../../../database/entities/index.js';

/** Schema validate query — loc theo trang thai/counselor/client/thoi gian. */
const statsQuerySchema = z.object({
  status: z
    .enum(['scheduled', 'proposed', 'completed', 'cancelled', 'no-show'])
    .optional(),
  counselorId: z.string().max(64).optional(),
  clientId: z.string().max(64).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

/** So ngay cua so KPI "trong 30 ngay gan nhat". */
const KPI_WINDOW_DAYS = 30;

/** Lay thoi diem 30 ngay truoc so voi hien tai (ms epoch). */
function sinceDaysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/**
 * Tinh phan tram cai thien PHQ-9 trung binh.
 *
 * Voi moi client co >= 2 lan assessment (sap theo `assessed_at`), tinh
 * `(first - last) / first * 100` roi lay trung binh cong. Client nao khong
 * co du lieu hoac chi co 1 lan → bo qua. Tra ve 0 neu khong co client
 * hop le nao.
 *
 * @param phqRepo - TypeORM repository cho Phq9Assessment.
 */
async function computePhq9ImprovementPct(
  phqRepo: ReturnType<DataSource['getRepository']>,
): Promise<number> {
  // Lay cac client co >= 2 assessment de tinh cai thien.
  const rows = await phqRepo
    .createQueryBuilder('p')
    .select('p.client_id', 'clientId')
    .addSelect('COUNT(*)', 'cnt')
    .groupBy('p.client_id')
    .having('COUNT(*) >= :minCnt', { minCnt: 2 })
    .getRawMany<{ clientId: string; cnt: string }>();

  if (rows.length === 0) return 0;

  let totalImprovement = 0;
  let countedClients = 0;

  for (const { clientId } of rows) {
    const assessments = await phqRepo.find({
      where: { clientId },
      order: { assessedAt: 'ASC' },
    });
    if (assessments.length < 2) continue;
    const first = assessments[0];
    const last = assessments[assessments.length - 1];
    if (!first || !last || first.score <= 0) continue;
    const improvement = ((first.score - last.score) / first.score) * 100;
    totalImprovement += improvement;
    countedClients += 1;
  }

  if (countedClients === 0) return 0;
  return Math.round(totalImprovement / countedClients);
}

export function createAdminSessionsRouter(dataSource: DataSource): Router {
  const router = Router();
  const sessionRepo = dataSource.getRepository(TherapySession);
  const userRepo = dataSource.getRepository(User);
  const curriculumRepo = dataSource.getRepository(TreatmentCurriculum);
  const phqRepo = dataSource.getRepository(Phq9Assessment);

  /**
   * GET /api/v1/admin/sessions/stats — tong quan + danh sach phien moi nhat.
   *
   * Query (optional): status, counselorId, clientId, from, to.
   * Response: { kpis, sessions }.
   */
  router.get(
    '/stats',
    requireAuth,
    roleGuard('admin', 'supervisor'),
    validate({ query: statsQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof statsQuerySchema> })
        .validatedQuery;

      // === KPI: thong ke 30 ngay gan nhat ===
      const windowStart = sinceDaysAgo(KPI_WINDOW_DAYS);
      const sessionQb = sessionRepo
        .createQueryBuilder('s')
        .where('s.scheduled_at >= :windowStart', { windowStart });
      const sessionsInWindow = await sessionQb.getMany();
      const completedInWindow = sessionsInWindow.filter(
        (s) => s.status === 'completed',
      ).length;
      const totalInWindow = sessionsInWindow.length;
      const completionRatePct =
        totalInWindow > 0
          ? Math.round((completedInWindow / totalInWindow) * 100)
          : 0;
      const phq9ImprovementPct = await computePhq9ImprovementPct(phqRepo);

      // === Sessions: 100 phien moi nhat, loc theo query ===
      const listQb = sessionRepo
        .createQueryBuilder('s')
        .orderBy('s.scheduled_at', 'DESC')
        .take(100);
      if (q.status) listQb.andWhere('s.status = :status', { status: q.status });
      if (q.counselorId)
        listQb.andWhere('s.counselor_id = :counselorId', {
          counselorId: q.counselorId,
        });
      if (q.clientId)
        listQb.andWhere('s.client_id = :clientId', { clientId: q.clientId });
      if (q.from) listQb.andWhere('s.scheduled_at >= :from', { from: q.from });
      if (q.to) listQb.andWhere('s.scheduled_at <= :to', { to: q.to });

      const sessions = await listQb.getMany();

      // Gom client + counselor + curriculum theo batch de giam N+1.
      const userIds = new Set<string>();
      const curriculumIds = new Set<string>();
      for (const s of sessions) {
        if (s.clientId) userIds.add(s.clientId);
        if (s.counselorId) userIds.add(s.counselorId);
        if (s.courseId) curriculumIds.add(s.courseId);
      }

      const users = userIds.size > 0
        ? await userRepo
            .createQueryBuilder('u')
            .select(['u.id', 'u.full_name', 'u.role'])
            .where('u.id IN (:...ids)', { ids: [...userIds] })
            .getMany()
        : [];
      const userMap = new Map(users.map((u) => [u.id, u]));

      const curricula = curriculumIds.size > 0
        ? await curriculumRepo
            .createQueryBuilder('c')
            .select(['c.id', 'c.title'])
            .where('c.id IN (:...ids)', { ids: [...curriculumIds] })
            .getMany()
        : [];
      const curriculumMap = new Map(curricula.map((c) => [c.id, c.title]));

      // Map ra payload FE dang can.
      const sessionPayload = sessions.map((s) => {
        const client = s.clientId ? userMap.get(s.clientId) : null;
        const counselor = s.counselorId ? userMap.get(s.counselorId) : null;
        return {
          id: s.id,
          scheduledAt: s.scheduledAt ? s.scheduledAt.toISOString() : null,
          clientName: client?.fullName ?? s.clientName ?? null,
          counselorName: counselor?.fullName ?? null,
          courseId: s.courseId ?? null,
          courseTitle: s.courseId ? (curriculumMap.get(s.courseId) ?? null) : null,
          sessionNumber: s.sessionNumber ?? null,
          type: s.type,
          status: s.status,
        };
      });

      res.json({
        kpis: {
          totalMonth: totalInWindow,
          completed: completedInWindow,
          completionRatePct,
          phq9ImprovementPct,
        },
        sessions: sessionPayload,
      });
    }),
  );

  return router;
}