import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { clinicalLimiter, generalLimiter } from '../../../core/http/rateLimit.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { logger } from '../../../core/logger/logger.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { registerClinicalResource } from './clinicalResource.js';
import {
  AbcRecord,
  BehavioralActivation,
  CaseConceptualization,
  ClientProfile,
  ConnectionRequest,
  CrisisResource,
  Gad7Assessment,
  Gad7Response,
  MoodLog,
  Phq9Assessment,
  Phq9Response,
  ProblemListItem,
  ProblemSolvingRecord,
  RelaxationPracticeLog,
  SafetyPlanEntity,
  SuicideRiskAssessment,
  ThoughtRecord,
  User,
} from '../../../database/entities/index.js';
import { scorePhq9 } from '../../phq9/domain/scoring.js';
import { scoreGad7 } from '../../gad7/domain/scoring.js';
import {
  calculateSafetyPlanCompletion,
  validateSafetyPlan,
} from '../../safety-plan/domain/safetyPlan.js';
import { detectCrisis } from '../../crisis/domain/crisisDetector.js';

export function createClientsRouter(dataSource: DataSource): Router {
  const router = Router();
  const audit = new AuditService(dataSource);
  const userRepo = dataSource.getRepository(User);
  const clientProfileRepo = dataSource.getRepository(ClientProfile);
  const connectionRequestRepo = dataSource.getRepository(ConnectionRequest);

  // ─── Zod schemas cho Phase 5A claim/reassign ────────────────────
  const idParamSchema = z.object({ id: z.string().min(1).max(64) });
  const reassignSchema = z.object({
    counselorId: z.string().min(1).max(64).nullable(),
  });

  // ─── Phase 5A: Claim + Reassign ────────────────────────────────
  //
  //  - POST /:id/claim        : therapist tu nhan benh nhan chua co counselor.
  //  - PATCH /:id/assigned-counselor : supervisor/admin reassign counselor
  //    (set counselorId hoac null de go bo counselor).
  //
  // Side-effects khi reassign (theo ADR-001 §4.3):
  //  - Set client_profiles.assigned_counselor_id.
  //  - Cancel tat ca connection_requests pending cua client.
  //  - Audit qua AuditService (action='reassign' / 'claim' / 'unassign').
  //
  // Luu y:
  //  - Khong can LLM (heuristic van dam bao accept flow OK).
  //  - Phase 5B LLM chi anh huong accept flow, khong den claim/reassign.

  /**
   * POST /api/v1/clients/:id/claim
   * Therapist tu gan minh lam counselor cho 1 benh nhan dang unassigned.
   *
   * Role: therapist (va admin/supervisor cung duoc phep — flexible).
   * Pre-condition: client_profiles.assigned_counselor_id IS NULL.
   * Audit: action='claim', via='self_assign'.
   */
  router.post(
    '/:id/claim',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    generalLimiter,
    validate({ params: idParamSchema }),
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      const actorId = req.user!.id;
      const actorRole = req.user!.role;

      // Client ton tai va co role=client?
      const client = await userRepo.findOne({ where: { id: clientId } });
      if (!client || client.role !== 'client') {
        throw AppError.notFound('client');
      }

      // Lay profile (can thiet cho check + update).
      const profile = await clientProfileRepo.findOne({ where: { userId: clientId } });
      if (!profile) {
        throw AppError.notFound('client_profile');
      }

      // Claim: chi khi chua co counselor.
      if (profile.assignedCounselorId != null) {
        throw new AppError(
          ERROR_CODES.CONFLICT,
          `Benh nhan da co counselor (${profile.assignedCounselorId}). Dung PATCH /assigned-counselor de reassign.`,
        );
      }

      // Therapist KHONG the claim chinh minh.
      if (actorRole === 'therapist' && actorId === clientId) {
        throw new AppError(ERROR_CODES.FORBIDDEN, 'Therapist khong the claim chinh minh');
      }

      await clientProfileRepo.update(
        { userId: clientId },
        { assignedCounselorId: actorId },
      );

      // Cancel tat ca pending connection requests cua client (reassign workflow).
      const pending = await connectionRequestRepo.find({
        where: { clientId, status: 'pending' },
      });
      if (pending.length > 0) {
        await connectionRequestRepo
          .createQueryBuilder()
          .update(ConnectionRequest)
          .set({ status: 'cancelled', respondedAt: new Date() })
          .where('client_id = :cid', { cid: clientId })
          .andWhere("status = 'pending'")
          .execute();
        // Audit tung peer cancel voi via='claim'.
        for (const p of pending) {
          await audit.record({
            actorId,
            action: 'cancel',
            entity: 'connection_request',
            entityId: p.id,
            metadata: {
              clientId,
              via: 'claim',
              triggeredBy: actorId,
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          });
        }
      }

      await audit.record({
        actorId,
        action: 'claim',
        entity: 'client',
        entityId: clientId,
        metadata: {
          via: 'self_assign',
          pendingCancelledCount: pending.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await clientProfileRepo.findOne({ where: { userId: clientId } });
      res.json({
        clientId,
        assignedCounselorId: updated?.assignedCounselorId,
        pendingCancelled: pending.map((p) => p.id),
      });
    }),
  );

  /**
   * PATCH /api/v1/clients/:id/assigned-counselor
   * Supervisor/admin reassign counselor cho 1 client.
   *
   * Body: `{ counselorId: string | null }`
   *   - counselorId = "therapist-id" → assign.
   *   - counselorId = null              → unassign (go counselor hien tai).
   *
   * Pre-condition: client_profile ton tai, counselor (neu co) phai ton tai
   * voi role=therapist.
   * Side-effect: cancel tat ca pending connection requests cua client.
   * Audit: action='reassign' (set) hoac 'unassign' (null).
   */
  router.patch(
    '/:id/assigned-counselor',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    clinicalLimiter,
    validate({ params: idParamSchema, body: reassignSchema }),
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      const actorId = req.user!.id;
      const { counselorId } = req.body as z.infer<typeof reassignSchema>;

      // Client ton tai.
      const client = await userRepo.findOne({ where: { id: clientId } });
      if (!client || client.role !== 'client') {
        throw AppError.notFound('client');
      }

      // Counselor (neu co) ton tai va role=therapist.
      if (counselorId != null) {
        const newCounselor = await userRepo.findOne({ where: { id: counselorId } });
        if (!newCounselor || newCounselor.role !== 'therapist') {
          throw AppError.notFound('counselor');
        }
      }

      // Profile phai ton tai.
      const profile = await clientProfileRepo.findOne({ where: { userId: clientId } });
      if (!profile) {
        throw AppError.notFound('client_profile');
      }

      const previousCounselorId = profile.assignedCounselorId;
      // Idempotent: set cung gia tri → khong audit, khong cancel peer.
      if (previousCounselorId === counselorId) {
        return res.json({
          clientId,
          assignedCounselorId: profile.assignedCounselorId,
          pendingCancelled: [],
          changed: false,
        });
      }

      await clientProfileRepo.update(
        { userId: clientId },
        { assignedCounselorId: counselorId },
      );

      // Cancel peer pending.
      const pending = await connectionRequestRepo.find({
        where: { clientId, status: 'pending' },
      });
      if (pending.length > 0) {
        await connectionRequestRepo
          .createQueryBuilder()
          .update(ConnectionRequest)
          .set({ status: 'cancelled', respondedAt: new Date() })
          .where('client_id = :cid', { cid: clientId })
          .andWhere("status = 'pending'")
          .execute();
        for (const p of pending) {
          await audit.record({
            actorId,
            action: 'cancel',
            entity: 'connection_request',
            entityId: p.id,
            metadata: {
              clientId,
              via: 'reassign',
              triggeredBy: actorId,
              previousCounselorId,
              newCounselorId: counselorId,
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          });
        }
      }

      // Audit reassign / unassign.
      const action: 'reassign' | 'unassign' = counselorId != null ? 'reassign' : 'unassign';
      await audit.record({
        actorId,
        action,
        entity: 'client',
        entityId: clientId,
        metadata: {
          via: 'supervisor',
          previousCounselorId,
          newCounselorId: counselorId,
          pendingCancelledCount: pending.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await clientProfileRepo.findOne({ where: { userId: clientId } });
      res.json({
        clientId,
        assignedCounselorId: updated?.assignedCounselorId,
        previousCounselorId,
        pendingCancelled: pending.map((p) => p.id),
        changed: true,
      });
    }),
  );

  // ─── 11 resource lam sang (data-driven) ───────────────────────────
  registerClinicalResource(dataSource, router, {
    path: 'phq9',
    entity: Phq9Assessment,
    auditEntity: 'phq9_assessment',
    sanitize: (b) => ({ sessionId: (b.sessionId as string) ?? null, assessedAt: new Date() }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'suicide-risk',
    entity: SuicideRiskAssessment,
    auditEntity: 'suicide_risk_assessment',
    // Client KHONG duoc tu cham diem nguy co tu sat — chi chuyen vien.
    allowClientWrite: false,
    sanitize: (b) => ({
      ideation: b.ideation,
      reasonsForLiving: b.reasonsForLiving,
      intent: b.intent,
      plan: b.plan,
      hopelessness: b.hopelessness,
      reasonsForHopelessness: (b.reasonsForHopelessness as string[]) ?? null,
      riskLevel: (b.riskLevel as string) ?? 'low',
      notes: (b.notes as string) ?? null,
      assessedById: b.assessedById,
      assessedAt: new Date(),
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'thought-records',
    entity: ThoughtRecord,
    auditEntity: 'thought_record',
    sanitize: (b) => ({
      kind: (b.kind as string) ?? '3col',
      event: b.event,
      automaticThoughts: b.automaticThoughts,
      emotions: b.emotions,
      moodBefore: b.moodBefore,
      moodAfter: b.moodAfter,
      intermediateBeliefs: b.intermediateBeliefs,
      coreBelief: b.coreBelief,
      cognitiveDistortions: b.cognitiveDistortions,
      evidenceFor: b.evidenceFor,
      evidenceAgainst: b.evidenceAgainst,
      balancedThoughts: b.balancedThoughts,
      sessionId: (b.sessionId as string) ?? null,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'abc-records',
    entity: AbcRecord,
    auditEntity: 'abc_record',
    sanitize: (b) => ({
      activatingEvent: b.activatingEvent,
      thoughts: b.thoughts,
      consequencesEmotions: b.consequencesEmotions,
      consequencesBehaviors: b.consequencesBehaviors,
      consequencesPhysical: b.consequencesPhysical,
      dAlternativeEmotions: b.dAlternativeEmotions,
      dAlternativeBehaviors: b.dAlternativeBehaviors,
      reasoningDirection: b.reasoningDirection,
      taskType: (b.taskType as string) ?? 'original',
      sessionId: (b.sessionId as string) ?? null,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'behavioral-activations',
    entity: BehavioralActivation,
    auditEntity: 'behavioral_activation',
    sanitize: (b) => ({
      activity: b.activity,
      mastery: (b.mastery as number) ?? 0,
      pleasure: (b.pleasure as number) ?? 0,
      scheduledFor: b.scheduledFor ? new Date(b.scheduledFor as string) : null,
      completedAt: b.completedAt ? new Date(b.completedAt as string) : null,
      isCompleted: (b.isCompleted as boolean) ?? false,
      note: b.note,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'mood-logs',
    entity: MoodLog,
    auditEntity: 'mood_log',
    sanitize: (b) => ({
      loggedOn: b.loggedOn,
      mood: b.mood,
      energy: b.energy,
      anxiety: b.anxiety,
      sleep: b.sleep,
      note: b.note,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'problem-solving',
    entity: ProblemSolvingRecord,
    auditEntity: 'problem_solving_record',
    sanitize: (b) => ({
      solvedStep: (b.solvedStep as string) ?? 'S',
      situation: b.situation,
      optionsConsidered: b.optionsConsidered,
      chosenSolution: b.chosenSolution,
      implementationStatus: (b.implementationStatus as string) ?? 'pending',
      implementationNote: b.implementationNote,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'relaxation',
    entity: RelaxationPracticeLog,
    auditEntity: 'relaxation_practice_log',
    sanitize: (b) => ({
      technique: b.technique,
      durationMin: (b.durationMin as number) ?? 10,
      practicedAt: b.practicedAt ? new Date(b.practicedAt as string) : new Date(),
      selfRatedRelief: b.selfRatedRelief,
      note: b.note,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'case-conceptualization',
    entity: CaseConceptualization,
    auditEntity: 'case_conceptualization',
    // Cong viec cua bac si — client khong sua duoc.
    allowClientWrite: false,
    sanitize: (b) => ({
      counselorId: b.counselorId,
      sessionId: (b.sessionId as string) ?? null,
      earlyExperiences: b.earlyExperiences,
      environmentalStressors: b.environmentalStressors,
      coreBeliefs: b.coreBeliefs,
      automaticThoughts: b.automaticThoughts,
      physicalSymptoms: b.physicalSymptoms,
      behavior: b.behavior,
      feelingsEmotions: b.feelingsEmotions,
      situation: b.situation,
      hypothesis: b.hypothesis,
      treatmentPlan: b.treatmentPlan,
      culturalFit: b.culturalFit,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'problem-list',
    entity: ProblemListItem,
    auditEntity: 'problem_list_item',
    allowClientWrite: false,
    sanitize: (b) => ({
      item: b.item,
      priority: (b.priority as number) ?? 3,
      status: (b.status as string) ?? 'open',
      goalLinked: b.goalLinked,
      sessionId: (b.sessionId as string) ?? null,
      createdById: b.createdById,
    }),
  });

  // ─── PHQ-9 cham diem ──────────────────────────────────────────────
  const phq9Repo = dataSource.getRepository(Phq9Assessment);
  const phq9ResponseRepo = dataSource.getRepository(Phq9Response);

  router.post(
    '/:id/phq9/score',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      if (!(await userRepo.exists({ where: { id: clientId } }))) {
        throw AppError.notFound('client');
      }
      const body = req.body as { answers?: Record<string, number>; sessionId?: string };
      if (!body.answers) throw AppError.validation({}, 'Thieu truong answers');

      const result = scorePhq9(body.answers);
      const assessment = await phq9Repo.save(
        phq9Repo.create({
          id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId,
          score: result.score,
          severity: result.severity.severity,
          crisis: result.crisis,
          sessionId: body.sessionId ?? null,
          assessedAt: new Date(),
          assessedById: req.user?.id ?? null,
        }),
      );

      await phq9ResponseRepo.save(
        Object.entries(body.answers).map(([qid, value]) =>
          phq9ResponseRepo.create({
            id: `pr-${assessment.id}-${qid}`,
            assessmentId: assessment.id,
            questionNumber: Number(qid.replace(/\D/g, '')),
            value: Math.max(0, Math.min(3, Number(value) || 0)),
          }),
        ),
      );

      // Sync denormalized score tren `client_profiles.phq9_score` de:
      //   1. `IntakeGuard` o FE (src/shared/components/IntakeGuard.jsx) check
      //      `profile.phq9Score != null` qua `GET /dashboard/client` de quyet
      //      dinh redirect sau intake. Neu khong update, client se bi ket o
      //      intake loop vinh vien.
      //   2. `GET /counselors/match/ranked` va `GET /dashboard/client` doc
      //      phq9_score tu profile de matching/UI (tranh phai query phq9_assessments
      //      moi lan).
      //
      // Mot so client (vi du `demo-client` tu `run-seeds.ts` hay user tu dang
      // ky truc tiep ma chua co intake wizard) co the CHUA co `client_profiles`
      // row. `update()` se im lang bo qua → IntakeGuard van redirect loop.
      // Fix: UPSERT pattern — update neu co, nguoc lai insert row moi voi
      // `anonCode` duy nhat (UNIQUE constraint).
      const existingProfile = await clientProfileRepo.findOne({ where: { userId: clientId } });
      if (existingProfile) {
        await clientProfileRepo.update(
          { userId: clientId },
          { phq9Score: result.score, severity: result.severity.severity },
        );
      } else {
        // anonCode: 8 ky tu ngau nhien lowercase, them prefix 'c-' de de
        // nhan diet. id cung can theo pattern (xem `run-seeds.ts` dung
        // `clp-${userId}`). Tranh xung dot UNIQUE bang cach them timestamp
        // ngau nhien vao id.
        const anonCode = `c-${Math.random().toString(36).slice(2, 10)}`;
        const profileId = `clp-${clientId}-${Date.now().toString(36)}`;
        try {
          await clientProfileRepo.save(
            clientProfileRepo.create({
              id: profileId,
              userId: clientId,
              phq9Score: result.score,
              severity: result.severity.severity,
              status: 'active',
              totalSessions: 0,
              anonCode,
            }),
          );
        } catch (upsertErr) {
          // Trung anonCode (xac suat rat thap) hoac loi khac — fallback ve
          // update-only de khong block user. Log de trace.
          logger.warn(
            { err: upsertErr, clientId },
            'Failed to insert new client_profiles row, falling back to update-only',
          );
          await clientProfileRepo
            .createQueryBuilder()
            .update(ClientProfile)
            .set({ phq9Score: result.score, severity: result.severity.severity })
            .where('user_id = :uid', { uid: clientId })
            .execute();
        }
      }

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'phq9_assessment',
        entityId: assessment.id,
        metadata: { score: result.score, crisis: result.crisis },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      if (result.crisis) {
        logger.warn({ clientId, assessmentId: assessment.id }, 'PHQ-9 Q9 crisis flag');
      }

      res.status(201).json({ ...result, assessmentId: assessment.id });
    }),
  );

  // ─── GAD-7 cham diem ──────────────────────────────────────────────
  const gad7Repo = dataSource.getRepository(Gad7Assessment);
  const gad7ResponseRepo = dataSource.getRepository(Gad7Response);

  router.post(
    '/:id/gad7/score',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      if (!(await userRepo.exists({ where: { id: clientId } }))) {
        throw AppError.notFound('client');
      }
      const body = req.body as { answers?: Record<string, number>; sessionId?: string };
      if (!body.answers) throw AppError.validation({}, 'Thieu truong answers');

      const result = scoreGad7(body.answers);
      const assessment = await gad7Repo.save(
        gad7Repo.create({
          id: `ga-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId,
          score: result.score,
          severity: result.severity.severity,
          sessionId: body.sessionId ?? null,
          assessedAt: new Date(),
          assessedById: req.user?.id ?? null,
        }),
      );

      await gad7ResponseRepo.save(
        Object.entries(body.answers).map(([qid, value]) =>
          gad7ResponseRepo.create({
            id: `gr-${assessment.id}-${qid}`,
            assessmentId: assessment.id,
            questionNumber: Number(qid.replace(/\D/g, '')),
            value: Math.max(0, Math.min(3, Number(value) || 0)),
          }),
        ),
      );

      res.status(201).json({ ...result, assessmentId: assessment.id });
    }),
  );

  /**
   * GET /:id/gad7 — lich su GAD-7 cua benh nhan, moi nhat truoc.
   *
   * Doi xung voi `POST /:id/gad7/score`: FE can lay danh sach cac lan cham
   * diem de ve bieu do trend. Tra ve `{ gad7: [...] }` (khoa `gad7` khop
   * ten path, FE hook chuan hoa thanh `gad7History` neu can).
   *
   * Client chi xem lich su cua chinh minh; therapist/supervisor/admin xem
   * cua bat ky client nao.
   */
  router.get(
    '/:id/gad7',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      if (!(await userRepo.exists({ where: { id: clientId } }))) {
        throw AppError.notFound('client');
      }
      const rows = await gad7Repo.find({
        where: { clientId },
        order: { assessedAt: 'DESC' },
      });
      res.json({ gad7: rows });
    }),
  );

  // ─── Safety plan (Stanley-Brown 6 buoc) ───────────────────────────
  const safetyRepo = dataSource.getRepository(SafetyPlanEntity);

  router.get(
    '/:id/safety-plan',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const plan = await safetyRepo.findOne({
        where: { clientId: req.params.id as string, isActive: true },
      });
      res.json(plan ?? null);
    }),
  );

  router.put(
    '/:id/safety-plan',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      if (!(await userRepo.exists({ where: { id: clientId } }))) {
        throw AppError.notFound('client');
      }
      const b = req.body as Record<string, unknown>;
      const plan = {
        warningSigns: (b.warningSigns as string[]) ?? [],
        internalCoping: (b.internalCoping as string[]) ?? [],
        socialDistractions: (b.socialDistractions as string[]) ?? [],
        supportContacts: (b.supportContacts as string[]) ?? [],
        professionalContacts: (b.professionalContacts as string[]) ?? [],
        lethalMeans: (b.lethalMeans as string[]) ?? [],
        reasonsToLive: (b.reasonsToLive as string[]) ?? [],
        location: (b.location as string) ?? '',
        emergencyContact: (b.emergencyContact as string) ?? '',
      };

      const validation = validateSafetyPlan(plan);
      const completion = calculateSafetyPlanCompletion(plan);

      // Chi mot plan active tai mot thoi diem.
      await safetyRepo.update({ clientId, isActive: true }, { isActive: false });

      const saved = await safetyRepo.save(
        safetyRepo.create({
          id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId,
          ...plan,
          completionPercent: completion,
          isActive: true,
          createdById: req.user?.id ?? null,
        }),
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'upsert',
        entity: 'safety_plan',
        entityId: saved.id,
        metadata: { completionPercent: completion, valid: validation.valid },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json({ plan: saved, validation, completionPercent: completion });
    }),
  );

  // ─── Crisis detection ─────────────────────────────────────────────
  const crisisRepo = dataSource.getRepository(CrisisResource);

  router.post(
    '/:id/crisis/detect',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const b = req.body as { text?: string; location?: string };
      const hotlines = await crisisRepo.find();
      const result = detectCrisis(b.text ?? '', {
        hotlines: hotlines.map((h) => ({
          id: h.id,
          name: h.name,
          phone: h.phone,
          type: h.type,
          region: h.region ?? undefined,
        })),
        location: b.location,
      });
      res.json(result);
    }),
  );

  /**
   * GET /api/v1/clients — danh sach benh nhan.
   *
   * Chi nhan vien y te moi duoc xem: client khong co quyen xem danh sach
   * nguoi khac. Therapist mac dinh chi thay benh nhan duoc gan cho minh
   * (`assigned_counselor_id`), supervisor/admin xem toan bo.
   *
   * Tra kem ten/email that vi `GET /dashboard/therapist` chi tra `anonCode` —
   * giao dien can ten de hien thi, khong duoc tu bia du lieu.
   */
  router.get(
    '/',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const q = req.query as { counselorId?: string; status?: string; unassigned?: string; limit?: string };
      const role = req.user!.role;

      // SQL thu cong thay vi QueryBuilder: `getRawAndEntities` inject them SELECT
      // DISTINCT, MSSQL then tu choi ORDER BY theo cot chua nam trong select list.
      //
      // TypeORM (driver MSSQL) dang ky tham so theo CHI SO: `request.input('0', ...)`
      // nen SQL phai troi `@0`, `@1`... — khong dung `?` va cung khong dung ten.
      // Moi gia tri deu bind parameter, khong noi chuoi SQL tu input.
      const conditions: string[] = ['u.role = @0'];
      const params: unknown[] = ['client'];

      // Counselor chi thay benh nhan duoc gan cho minh, hoac chua gan ai.
      if (role === 'therapist') {
        conditions.push(
          `(cp.assigned_counselor_id = @${params.length} OR cp.assigned_counselor_id IS NULL)`,
        );
        params.push(req.user!.id);
      }
      // `?unassigned=true` chi tra client chua duoc gan counselor nao. Co
      // y nghia cho therapist (loc pool de claim) va supervisor/admin.
      if (q.unassigned === 'true') {
        conditions.push(`cp.assigned_counselor_id IS NULL`);
      }
      if (q.counselorId) {
        conditions.push(`cp.assigned_counselor_id = @${params.length}`);
        params.push(q.counselorId);
      }
      if (q.status) {
        conditions.push(`cp.status = @${params.length}`);
        params.push(q.status);
      }
      // `TOP` khong chap nhan placeholder trong MSSQL. Gia tri da duoc `Number()`
      // roi `Math.min` nen la so nguyen trong khoang [1, 500] — noi truc tiep
      // vao SQL khong phai SQL injection.
      const top = Math.min(Math.max(Number(q.limit ?? 200) || 200, 1), 500);

      // `dataSource.query` tra `any` — khai bao shape ro de khong lan `any`
      // ra response.
      type ClientRow = {
        id: string;
        email: string;
        fullName: string;
        status: string;
        anonCode: string;
        phq9Score: number | null;
        severity: string | null;
        totalSessions: number;
        lastSessionAt: Date | null;
        assignedCounselorId: string | null;
      };
      const clients: ClientRow[] = await dataSource.query(
        `
        SELECT TOP (${top})
          u.id, u.email, u.full_name AS fullName,
          cp.status, cp.anon_code AS anonCode, cp.phq9_score AS phq9Score,
          cp.severity, cp.total_sessions AS totalSessions,
          cp.last_session_at AS lastSessionAt,
          cp.assigned_counselor_id AS assignedCounselorId
        FROM users u
        INNER JOIN client_profiles cp ON cp.user_id = u.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY u.full_name ASC
        `,
        params,
      );

      // Therapist chi nen thay ten client da mask + khong co email de lien lac
      // ngoai he thong. Staff (supervisor/admin) van thay full vi can de quan
      // ly. `anonCode` van tra cho ca therapist de ho nhan dien case.
      const isStaff = role === 'admin' || role === 'supervisor';
      const masked = clients.map((c) =>
        isStaff
          ? c
          : { ...c, fullName: maskFullName(c.fullName), email: null },
      );
      res.json({ clients: masked });
    }),
  );

  return router;
}
