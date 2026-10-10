/**
 * Dashboard module — so lieu tong hop cho tung role.
 *
 * Moi endpoint tra payload rieng cho tung vai tro de frontend khong phai
 * tinh lai chi so o client. Ket qua tinh truc tiep tu DB bang COUNT
 * nho — khong materialize bang trung gian.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import {
  Alert,
  ClientProfile,
  CounselorProfile,
  Enrollment,
  Gad7Assessment,
  MoodLog,
  Phq9Assessment,
  PlatformStat,
  QuizAssignment,
  SafetyPlanEntity,
  TherapySession,
  User,
} from '../../../database/entities/index.js';
import { phq9SeverityFromScore } from '../../phq9/domain/scoring.js';
import { SEVERITY_LABEL_VI, type Severity } from '../../../config/constants.js';

const rangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

function severityDistribution(
  rows: Array<{ severity: string | null }>,
): Record<string, number> {
  const out: Record<string, number> = {
    minimal: 0,
    mild: 0,
    moderate: 0,
    'moderately-severe': 0,
    severe: 0,
  };
  for (const row of rows) {
    const key = row.severity;
    if (key && key in out) out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

export function createDashboardRouter(dataSource: DataSource): Router {
  const router = Router();
  const userRepo = dataSource.getRepository(User);
  const clientProfileRepo = dataSource.getRepository(ClientProfile);
  const counselorProfileRepo = dataSource.getRepository(CounselorProfile);
  const sessionRepo = dataSource.getRepository(TherapySession);
  const phqRepo = dataSource.getRepository(Phq9Assessment);
  const gadRepo = dataSource.getRepository(Gad7Assessment);
  const moodRepo = dataSource.getRepository(MoodLog);
  const alertRepo = dataSource.getRepository(Alert);
  const enrollmentRepo = dataSource.getRepository(Enrollment);
  const quizRepo = dataSource.getRepository(QuizAssignment);
  const safetyRepo = dataSource.getRepository(SafetyPlanEntity);
  const statRepo = dataSource.getRepository(PlatformStat);

  /** GET /api/v1/dashboard/stats — chi so public cua he thong. */
  router.get(
    '/stats',
    asyncHandler(async (_req, res) => {
      const stats = await statRepo.find({ order: { label: 'ASC' } });
      res.json({ stats });
    }),
  );

  /**
   * GET /api/v1/dashboard/client — client tu xem du lieu cua chinh minh.
   * KHONG nhan `:id` — benh nhan khong duoc xem du lieu cua nguoi khac.
   */
  router.get(
    '/client',
    requireAuth,
    roleGuard('client'),
    asyncHandler(async (req, res) => {
      const clientId = req.user!.id;
      const profile = await clientProfileRepo.findOneBy({ userId: clientId });

      const [phq, gad, moodCount, alertCount, activeEnrollments, safetyPlan] =
        await Promise.all([
          phqRepo.find({ where: { clientId }, order: { assessedAt: 'DESC' }, take: 10 }),
          gadRepo.find({ where: { clientId }, order: { assessedAt: 'DESC' }, take: 10 }),
          moodRepo.countBy({ clientId }),
          alertRepo.countBy({ clientId, status: 'pending' }),
          enrollmentRepo.countBy({ clientId, status: 'active' }),
          safetyRepo.findOne({ where: { clientId, isActive: true } }),
        ]);

      const counselor = profile?.assignedCounselorId
        ? await counselorProfileRepo.findOne({
            where: { userId: profile.assignedCounselorId },
            relations: { user: true },
          })
        : null;

      res.json({
        profile,
        counselor: counselor
          ? {
              id: counselor.userId,
              title: counselor.title,
              fullName: maskFullName(counselor.user?.fullName),
              specialty: counselor.specialty?.join(', ') ?? null,
              // Counselor chi duoc client lien lac qua chat noi bo, nen
              // khong tra avatar/email/phone/responseTime/location-day-du.
              avatar: null,
              email: null,
              phone: null,
              responseTime: null,
              location: null,
            }
          : null,
        phq9History: phq,
        gad7History: gad,
        counts: {
          moodLogs: moodCount,
          pendingAlerts: alertCount,
          activeEnrollments,
        },
        safetyPlan: safetyPlan
          ? { completionPercent: safetyPlan.completionPercent, updatedAt: safetyPlan.updatedAt }
          : null,
      });
    }),
  );

  /**
   * GET /api/v1/dashboard/therapist — counselor xem danh sach client duoc giao.
   * `:id` la counselor; counselor khong the xem cua nhau.
   */
  router.get(
    '/therapist',
    requireAuth,
    roleGuard('therapist'),
    asyncHandler(async (req, res) => {
      const counselorId = req.user!.id;
      const clients = await clientProfileRepo.find({
        where: { assignedCounselorId: counselorId },
        relations: { user: true },
        order: { updatedAt: 'DESC' },
      } as never);

      const upcoming = await sessionRepo.find({
        where: { counselorId },
        order: { scheduledAt: 'ASC' },
        take: 10,
      } as never);

      const clientIds = clients.map((c) => c.userId);
      const pendingAlerts =
        clientIds.length > 0
          ? await alertRepo
              .createQueryBuilder('a')
              .where('a.client_id IN (:...ids)', { ids: clientIds })
              .andWhere('a.status = :status', { status: 'pending' })
              .getMany()
          : [];

      res.json({
        clients: clients.map((c) => ({
          id: c.userId,
          anonCode: c.anonCode,
          severity: c.severity,
          severityLabel: c.severity
            ? (SEVERITY_LABEL_VI[c.severity as Severity] ?? c.severity)
            : null,
          phq9Score: c.phq9Score,
          totalSessions: c.totalSessions,
          lastSessionAt: c.lastSessionAt,
          status: c.status,
        })),
        upcomingSessions: upcoming,
        pendingAlerts,
        counts: {
          clients: clients.length,
          pendingAlerts: pendingAlerts.length,
          upcomingSessions: upcoming.length,
        },
      });
    }),
  );

  /** GET /api/v1/dashboard/supervisor — tong quan toan he thong + triage. */
  router.get(
    '/supervisor',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    validate({ query: rangeSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof rangeSchema> }).validatedQuery;

      const sessionQb = sessionRepo.createQueryBuilder('s');
      if (q.from) sessionQb.andWhere('s.scheduled_at >= :from', { from: q.from });
      if (q.to) sessionQb.andWhere('s.scheduled_at <= :to', { to: q.to });
      const sessionsInRange = await sessionQb.getMany();

      const statusCount: Record<string, number> = {};
      for (const s of sessionsInRange) {
        statusCount[s.status] = (statusCount[s.status] ?? 0) + 1;
      }

      const [clientCount, counselorCount, pendingAlerts, highAlerts, clientProfiles] =
        await Promise.all([
          userRepo.countBy({ role: 'client' }),
          userRepo.countBy({ role: 'therapist' }),
          alertRepo.countBy({ status: 'pending' }),
          alertRepo.countBy({ status: 'pending', severity: 'high' }),
          clientProfileRepo.find(),
        ]);

      res.json({
        totals: { clients: clientCount, counselors: counselorCount },
        alerts: { pending: pendingAlerts, highSeverity: highAlerts },
        sessions: {
          inRange: sessionsInRange.length,
          byStatus: statusCount,
        },
        clientSeverity: severityDistribution(
          clientProfiles.map((c) => ({ severity: c.severity })),
        ),
        counselorsNeedingSupervision: await userRepo.countBy({ role: 'therapist' }),
      });
    }),
  );

  /** GET /api/v1/dashboard/client/:id — supervisor/admin xem chi tiet 1 client. */
  router.get(
    '/client/:id',
    requireAuth,
    roleGuard('supervisor', 'admin', 'therapist'),
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      if (!(await userRepo.exists({ where: { id: clientId } }))) {
        throw AppError.notFound('client');
      }

      const profile = await clientProfileRepo.findOneBy({ userId: clientId });
      const [phq, gad, sessions, alerts] = await Promise.all([
        phqRepo.find({ where: { clientId }, order: { assessedAt: 'ASC' } }),
        gadRepo.find({ where: { clientId }, order: { assessedAt: 'ASC' } }),
        sessionRepo.find({ where: { clientId }, order: { scheduledAt: 'ASC' } } as never),
        alertRepo.find({ where: { clientId }, order: { createdAt: 'DESC' } }),
      ]);

      // Diem PHQ-9 gan nhat + xu huong so voi lan dau.
      const trend = buildPhqTrend(phq);

      res.json({ profile, phq9History: phq, gad7History: gad, sessions, alerts, trend });
    }),
  );

  /** GET /api/v1/dashboard/cohorts — phan bo muc do + quiz (admin). */
  router.get(
    '/cohorts',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    asyncHandler(async (_req, res) => {
      const [clientProfiles, assignments] = await Promise.all([
        clientProfileRepo.find(),
        quizRepo.find(),
      ]);

      const quizStats = {
        total: assignments.length,
        completed: assignments.filter((a) => a.status === 'completed').length,
        inProgress: assignments.filter((a) => a.status === 'in_progress').length,
        averageScore: (() => {
          const scored = assignments.filter((a) => a.score != null && a.maxScore);
          if (scored.length === 0) return 0;
          const sum = scored.reduce((acc, a) => acc + ((a.score ?? 0) / (a.maxScore || 1)) * 100, 0);
          return Math.round(sum / scored.length);
        })(),
      };

      res.json({
        clientSeverity: severityDistribution(
          clientProfiles.map((c) => ({ severity: c.severity })),
        ),
        quiz: quizStats,
      });
    }),
  );

  return router;
}

function buildPhqTrend(
  phq: Array<{ score: number; assessedAt: Date | null; severity: string }>,
): {
  latest: number | null;
  latestSeverity: Severity | null;
  changeFromFirst: number | null;
  improved: boolean | null;
} {
  if (phq.length === 0) {
    return { latest: null, latestSeverity: null, changeFromFirst: null, improved: null };
  }
  const first = phq[0]!;
  const latest = phq[phq.length - 1]!;
  const change = latest.score - first.score;
  return {
    latest: latest.score,
    latestSeverity: phq9SeverityFromScore(latest.score).severity,
    changeFromFirst: change,
    // Diem giam = trieu chung giam. Am = tot hon.
    improved: change < 0 ? true : change > 0 ? false : null,
  };
}
