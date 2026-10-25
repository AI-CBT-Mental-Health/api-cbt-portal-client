/**
 * Clients module — hồ sơ bệnh nhân, claim/reassign counselor, chấm PHQ-9/GAD-7.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Route giờ chỉ validate → gọi
 * `ClientsService` → trả DTO. Xem `ClientsService.ts` cho bảng ánh xạ đầy đủ
 * hành vi TypeORM → Drizzle.
 *
 * 11 resource lâm sàng được đăng ký data-driven qua `registerClinicalResource`
 * (bảng Drizzle thay cho entity class).
 */
import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { decodeCursor } from '../../../core/http/cursor.js';
import { CLIENT_CURSOR_SCOPE } from '../application/ClientsService.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { clinicalLimiter, generalLimiter } from '../../../core/http/rateLimit.js';
import { AppError } from '../../../core/errors/AppError.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { registerClinicalResource } from './clinicalResource.js';
import { ClientsService } from '../application/ClientsService.js';
import { type Db } from '../../../database/db.js';
import {
  abcRecords,
  behavioralActivations,
  caseConceptualizations,
  moodLogs,
  phq9Assessments,
  problemLists,
  problemSolvingRecords,
  relaxationPracticeLogs,
  suicideRiskAssessments,
  thoughtRecords,
} from '../../../database/drizzle/schema.js';

export function createClientsRouter(db: Db): Router {
  const router = Router();
  const service = new ClientsService(db);
  const audit = new DrizzleAuditService(db);

  // ─── Zod schemas cho Phase 5A claim/reassign ────────────────────
  const idParamSchema = z.object({ id: z.string().min(1).max(64) });
  const reassignSchema = z.object({
    counselorId: z.string().min(1).max(64).nullable(),
  });

  /**
   * Query của `GET /clients` — cursor pagination (keyset) + lọc.
   *
   * `limit` bị giới hạn [1, 500] vì service ép `TOP (n)` — `TOP` không
   * nhận placeholder trong MSSQL nên giá trị phải là số nguyên hợp lệ.
   * `cursor` hỏng → `decodeCursor` trả `null` → coi như lấy trang đầu,
   * không ném lỗi 400.
   */
  const listQuerySchema = z.object({
    counselorId: z.string().min(1).max(64).optional(),
    status: z.string().min(1).max(32).optional(),
    unassigned: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
    cursor: z.string().max(512).optional(),
  });

  // ─── Phase 5A: Claim + Reassign ────────────────────────────────
  //
  //  - POST /:id/claim        : supervisor/admin gan counselor cho benh nhan
  //    chua co counselor (Phase D — bac si KHONG tu claim).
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
   * Gan counselor cho 1 benh nhan dang unassigned.
   *
   * Role: **supervisor / admin** (Phase D — bác sĩ KHÔNG tự claim, việc phân
   * công là quyết định của giám sát viên).
   * Pre-condition: client_profiles.assigned_counselor_id IS NULL.
   * Audit: action='claim', via='self_assign'.
   */
  router.post(
    '/:id/claim',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    generalLimiter,
    validate({ params: idParamSchema }),
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      const actorId = req.user!.id;
      const actorRole = req.user!.role;

      const result = await service.claim(clientId, { id: actorId, role: actorRole });

      // Audit tung peer cancel voi via='claim'.
      for (const pendingId of result.pendingCancelled) {
        await audit.record({
          actorId,
          action: 'cancel',
          entity: 'connection_request',
          entityId: pendingId,
          metadata: {
            clientId,
            via: 'claim',
            triggeredBy: actorId,
          },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
      }

      await audit.record({
        actorId,
        action: 'claim',
        entity: 'client',
        entityId: clientId,
        metadata: {
          via: 'self_assign',
          pendingCancelledCount: result.pendingCancelled.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json(result);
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

      const result = await service.reassign(clientId, counselorId, {
        id: actorId,
        role: req.user!.role,
      });

      if (!result.changed) {
        // Idempotent: set cung gia tri → khong audit, khong cancel peer.
        return res.json({
          clientId: result.clientId,
          assignedCounselorId: result.assignedCounselorId,
          pendingCancelled: [],
          changed: false,
        });
      }

      // Audit tung peer cancel voi via='reassign'.
      for (const pendingId of result.pendingCancelled) {
        await audit.record({
          actorId,
          action: 'cancel',
          entity: 'connection_request',
          entityId: pendingId,
          metadata: {
            clientId,
            via: 'reassign',
            triggeredBy: actorId,
            previousCounselorId: result.previousCounselorId,
            newCounselorId: counselorId,
          },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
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
          previousCounselorId: result.previousCounselorId,
          newCounselorId: counselorId,
          pendingCancelledCount: result.pendingCancelled.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json({
        clientId: result.clientId,
        assignedCounselorId: result.assignedCounselorId,
        previousCounselorId: result.previousCounselorId,
        pendingCancelled: result.pendingCancelled,
        changed: true,
      });
    }),
  );

  // ─── 11 resource lam sang (data-driven) ───────────────────────────
  registerClinicalResource(db, router, {
    path: 'phq9',
    table: phq9Assessments,
    auditEntity: 'phq9_assessment',
    sanitize: (b) => ({ sessionId: (b.sessionId) ?? null, assessedAt: new Date() }),
  });

  registerClinicalResource(db, router, {
    path: 'suicide-risk',
    table: suicideRiskAssessments,
    auditEntity: 'suicide_risk_assessment',
    // Client KHONG duoc tu cham diem nguy co tu sat — chi chuyen vien.
    allowClientWrite: false,
    sanitize: (b) => ({
      ideation: b.ideation,
      reasonsForLiving: b.reasonsForLiving,
      intent: b.intent,
      plan: b.plan,
      hopelessness: b.hopelessness,
      reasonsForHopelessness: (b.reasonsForHopelessness) ?? null,
      riskLevel: (b.riskLevel) ?? 'low',
      notes: (b.notes) ?? null,
      assessedById: b.assessedById,
      assessedAt: new Date(),
    }),
  });

  registerClinicalResource(db, router, {
    path: 'thought-records',
    table: thoughtRecords,
    auditEntity: 'thought_record',
    sanitize: (b) => ({
      kind: (b.kind) ?? '3col',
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
      sessionId: (b.sessionId) ?? null,
    }),
  });

  registerClinicalResource(db, router, {
    path: 'abc-records',
    table: abcRecords,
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
      taskType: (b.taskType) ?? 'original',
      sessionId: (b.sessionId) ?? null,
    }),
  });

  registerClinicalResource(db, router, {
    path: 'behavioral-activations',
    table: behavioralActivations,
    auditEntity: 'behavioral_activation',
    sanitize: (b) => ({
      activity: b.activity,
      mastery: (b.mastery) ?? 0,
      pleasure: (b.pleasure) ?? 0,
      scheduledFor: b.scheduledFor ? new Date(b.scheduledFor as string) : null,
      completedAt: b.completedAt ? new Date(b.completedAt as string) : null,
      isCompleted: (b.isCompleted) ?? false,
      note: b.note,
    }),
  });

  registerClinicalResource(db, router, {
    path: 'mood-logs',
    table: moodLogs,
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

  registerClinicalResource(db, router, {
    path: 'problem-solving',
    table: problemSolvingRecords,
    auditEntity: 'problem_solving_record',
    sanitize: (b) => ({
      solvedStep: (b.solvedStep) ?? 'S',
      situation: b.situation,
      optionsConsidered: b.optionsConsidered,
      chosenSolution: b.chosenSolution,
      implementationStatus: (b.implementationStatus) ?? 'pending',
      implementationNote: b.implementationNote,
    }),
  });

  registerClinicalResource(db, router, {
    path: 'relaxation',
    table: relaxationPracticeLogs,
    auditEntity: 'relaxation_practice_log',
    sanitize: (b) => ({
      technique: b.technique,
      durationMin: (b.durationMin) ?? 10,
      practicedAt: b.practicedAt ? new Date(b.practicedAt as string) : new Date(),
      selfRatedRelief: b.selfRatedRelief,
      note: b.note,
    }),
  });

  registerClinicalResource(db, router, {
    path: 'case-conceptualization',
    table: caseConceptualizations,
    auditEntity: 'case_conceptualization',
    // Cong viec cua bac si — client khong sua duoc.
    allowClientWrite: false,
    sanitize: (b) => ({
      counselorId: b.counselorId,
      sessionId: (b.sessionId) ?? null,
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

  registerClinicalResource(db, router, {
    path: 'problem-list',
    table: problemLists,
    auditEntity: 'problem_list_item',
    allowClientWrite: false,
    sanitize: (b) => ({
      item: b.item,
      priority: (b.priority) ?? 3,
      status: (b.status) ?? 'open',
      goalLinked: b.goalLinked,
      sessionId: (b.sessionId) ?? null,
      createdById: b.createdById,
    }),
  });

  // ─── PHQ-9 cham diem ──────────────────────────────────────────────
  router.post(
    '/:id/phq9/score',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      const body = req.body as { answers?: Record<string, number>; sessionId?: string };
      if (!body.answers) throw AppError.validation({}, 'Thieu truong answers');

      const { assessmentId, result } = await service.scorePhq9Assessment({
        clientId,
        answers: body.answers,
        sessionId: body.sessionId ?? null,
        actorId: req.user?.id ?? null,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'phq9_assessment',
        entityId: assessmentId,
        metadata: { score: result.score, crisis: result.crisis },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json({ ...result, assessmentId });
    }),
  );

  // ─── GAD-7 cham diem ──────────────────────────────────────────────
  router.post(
    '/:id/gad7/score',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      const body = req.body as { answers?: Record<string, number>; sessionId?: string };
      if (!body.answers) throw AppError.validation({}, 'Thieu truong answers');

      const { assessmentId, result } = await service.scoreGad7Assessment({
        clientId,
        answers: body.answers,
        sessionId: body.sessionId ?? null,
        actorId: req.user?.id ?? null,
      });

      res.status(201).json({ ...result, assessmentId });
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
      const gad7 = await service.listGad7History(clientId);
      res.json({ gad7 });
    }),
  );

  // ─── Safety plan (Stanley-Brown 6 buoc) ───────────────────────────
  router.get(
    '/:id/safety-plan',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const plan = await service.getActiveSafetyPlan(req.params.id as string);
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

      const result = await service.upsertSafetyPlan({
        clientId,
        plan,
        actorId: req.user?.id ?? null,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'upsert',
        entity: 'safety_plan',
        entityId: (result.plan as { id: string } | null)?.id ?? '',
        metadata: {
          completionPercent: result.completionPercent,
          valid: result.validation.valid,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json({
        plan: result.plan,
        validation: result.validation,
        completionPercent: result.completionPercent,
      });
    }),
  );

  // ─── Crisis detection ─────────────────────────────────────────────
  router.post(
    '/:id/crisis/detect',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const b = req.body as { text?: string; location?: string };
      const result = await service.detectCrisis(b.text ?? '', b.location);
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
   *
   * Cursor pagination: `?cursor=xxx` → trang ke tiep. `nextCursor` = null khi
   * het du lieu.
   */
  router.get(
    '/',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    validate({ query: listQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listQuerySchema> })
        .validatedQuery;
      const role = req.user!.role;

      const page = await service.listClients({
        role,
        actorId: req.user!.id,
        counselorId: q.counselorId,
        status: q.status,
        unassigned: q.unassigned === 'true',
        limit: q.limit,
        cursor: decodeCursor(q.cursor, CLIENT_CURSOR_SCOPE),
      });

      // Therapist chi nen thay ten client da mask + khong co email de lien lac
      // ngoai he thong. Staff (supervisor/admin) van thay full vi can de quan
      // ly. `anonCode` van tra cho ca therapist de ho nhan dien case.
      const isStaff = role === 'admin' || role === 'supervisor';
      const masked = page.items.map((c) =>
        isStaff
          ? c
          : { ...c, fullName: maskFullName(c.fullName), email: null },
      );
      res.json({ clients: masked, nextCursor: page.nextCursor });
    }),
  );

  return router;
}
