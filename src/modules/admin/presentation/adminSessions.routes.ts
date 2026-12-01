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
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import {
  phq9Assessments,
  therapySessions,
  treatmentCurricula,
  users,
} from '../../../database/drizzle/schema.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';

/** Schema validate query — loc theo trang thai/counselor/client/thoi gian. */
const statsQuerySchema = z.object({
  search: z.string().max(200).optional(),
  courseTitle: z.string().max(255).optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(['scheduled', 'proposed', 'completed', 'cancelled', 'no-show']).optional(),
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
 */
async function computePhq9ImprovementPct(db: Db): Promise<number> {
  // Gom tat ca assessment theo client trong 1 query, sap theo `assessedAt`
  // de lay first/last cho tung client.
  //
  // Ban TypeORM goi 2 query: (1) `GROUP BY client_id HAVING COUNT(*) >= 2`
  // de tim client du dieu kien, (2) loop `find({ where: { clientId } })` cho
  // tung client. Drizzle gom (2) thanh 1 query cho tat ca client — ket qua
  // giong het, chi it vong I/O.
  const rows = await db
    .select({
      clientId: phq9Assessments.clientId,
      score: phq9Assessments.score,
    })
    .from(phq9Assessments)
    .where(isNull(phq9Assessments.deletedAt))
    .orderBy(asc(phq9Assessments.assessedAt));

  // `rows` da sort theo `assessedAt` — chi can phan tu dau/cuoi tung nhom.
  const byClient = new Map<string, { first: number; last: number; n: number }>();
  for (const row of rows) {
    const entry = byClient.get(row.clientId);
    if (!entry) {
      byClient.set(row.clientId, { first: row.score, last: row.score, n: 1 });
      continue;
    }
    entry.last = row.score;
    entry.n += 1;
  }

  let totalImprovement = 0;
  let countedClients = 0;

  for (const { first, last, n } of byClient.values()) {
    if (n < 2) continue;
    if (first <= 0) continue;
    const improvement = ((first - last) / first) * 100;
    totalImprovement += improvement;
    countedClients += 1;
  }

  if (countedClients === 0) return 0;
  return Math.round(totalImprovement / countedClients);
}

export function createAdminSessionsRouter(db: Db): Router {
  const router = Router();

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
      const kpiRows = await db
        .select({ status: therapySessions.status, cnt: count() })
        .from(therapySessions)
        .where(
          and(
            gte(therapySessions.scheduledAt, windowStart.toISOString()),
            isNull(therapySessions.deletedAt),
          ),
        )
        .groupBy(therapySessions.status);

      const totalInWindow = kpiRows.reduce((sum, r) => sum + Number(r.cnt), 0);
      const completedInWindow = Number(kpiRows.find((r) => r.status === 'completed')?.cnt ?? 0);
      const completionRatePct =
        totalInWindow > 0 ? Math.round((completedInWindow / totalInWindow) * 100) : 0;
      const phq9ImprovementPct = await computePhq9ImprovementPct(db);

      // === Sessions: 100 phien moi nhat, loc theo query ===
      const conditions = [isNull(therapySessions.deletedAt)];
      if (q.search?.trim()) {
        const pattern = `%${q.search.trim()}%`;
        conditions.push(sql`(${therapySessions.clientName} LIKE ${pattern} OR EXISTS (
          SELECT 1 FROM ${users} WHERE (${users.id} = ${therapySessions.clientId} OR ${users.id} = ${therapySessions.counselorId})
          AND (${users.fullName} LIKE ${pattern} OR ${users.nickname} LIKE ${pattern} OR ${users.uniqueCode} LIKE ${pattern})
        ))`);
      }
      if (q.courseTitle) {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM ${treatmentCurricula} WHERE ${treatmentCurricula.id} = ${therapySessions.courseId} AND ${treatmentCurricula.title} = ${q.courseTitle})`,
        );
      }
      if (q.status) conditions.push(eq(therapySessions.status, q.status));
      if (q.counselorId) conditions.push(eq(therapySessions.counselorId, q.counselorId));
      if (q.clientId) conditions.push(eq(therapySessions.clientId, q.clientId));
      if (q.from) conditions.push(gte(therapySessions.scheduledAt, q.from.toISOString()));
      if (q.to) conditions.push(lte(therapySessions.scheduledAt, q.to.toISOString()));

      const sessions = await db
        .select()
        .from(therapySessions)
        .where(and(...conditions))
        .orderBy(desc(therapySessions.scheduledAt), desc(therapySessions.id))
        .offset((q.page - 1) * q.limit)
        .fetch(q.limit);
      const [totals] = await db
        .select({ total: count() })
        .from(therapySessions)
        .where(and(...conditions));

      // Gom client + counselor + curriculum theo batch de giam N+1.
      const userIds = new Set<string>();
      const curriculumIds = new Set<string>();
      for (const s of sessions) {
        if (s.clientId) userIds.add(s.clientId);
        if (s.counselorId) userIds.add(s.counselorId);
        if (s.courseId) curriculumIds.add(s.courseId);
      }

      const userRows =
        userIds.size > 0
          ? await db
              .select({
                id: users.id,
                fullName: users.fullName,
                role: users.role,
              })
              .from(users)
              .where(inArray(users.id, [...userIds]))
          : [];
      const userMap = new Map(userRows.map((u) => [u.id, u]));

      const curriculumRows =
        curriculumIds.size > 0
          ? await db
              .select({ id: treatmentCurricula.id, title: treatmentCurricula.title })
              .from(treatmentCurricula)
              .where(inArray(treatmentCurricula.id, [...curriculumIds]))
          : [];
      const curriculumMap = new Map(curriculumRows.map((c) => [c.id, c.title]));

      // Map ra payload FE dang can.
      const sessionPayload = sessions.map((s) => {
        const client = s.clientId ? userMap.get(s.clientId) : null;
        const counselor = s.counselorId ? userMap.get(s.counselorId) : null;
        return {
          id: s.id,
          scheduledAt: s.scheduledAt ?? null,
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
        total: Number(totals?.total ?? 0),
        page: q.page,
        limit: q.limit,
      });
    }),
  );

  return router;
}
