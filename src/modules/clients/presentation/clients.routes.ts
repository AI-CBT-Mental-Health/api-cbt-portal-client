import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { AppError } from '../../../core/errors/AppError.js';
import { logger } from '../../../core/logger/logger.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { registerClinicalResource } from './clinicalResource.js';
import {
  AbcRecord,
  BehavioralActivation,
  CaseConceptualization,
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
      ideation: b.ideation as boolean,
      reasonsForLiving: b.reasonsForLiving as boolean,
      intent: b.intent as boolean,
      plan: b.plan as boolean,
      hopelessness: b.hopelessness as boolean,
      reasonsForHopelessness: (b.reasonsForHopelessness as string[]) ?? null,
      riskLevel: (b.riskLevel as string) ?? 'low',
      notes: (b.notes as string) ?? null,
      assessedById: b.assessedById as string,
      assessedAt: new Date(),
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'thought-records',
    entity: ThoughtRecord,
    auditEntity: 'thought_record',
    sanitize: (b) => ({
      kind: (b.kind as string) ?? '3col',
      event: b.event as string,
      automaticThoughts: b.automaticThoughts as string,
      emotions: b.emotions as string,
      moodBefore: b.moodBefore as number,
      moodAfter: b.moodAfter as number,
      intermediateBeliefs: b.intermediateBeliefs as string[],
      coreBelief: b.coreBelief as string,
      cognitiveDistortions: b.cognitiveDistortions as string[],
      evidenceFor: b.evidenceFor as string,
      evidenceAgainst: b.evidenceAgainst as string,
      balancedThoughts: b.balancedThoughts as string,
      sessionId: (b.sessionId as string) ?? null,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'abc-records',
    entity: AbcRecord,
    auditEntity: 'abc_record',
    sanitize: (b) => ({
      activatingEvent: b.activatingEvent as string,
      thoughts: b.thoughts as string,
      consequencesEmotions: b.consequencesEmotions as string[],
      consequencesBehaviors: b.consequencesBehaviors as string[],
      consequencesPhysical: b.consequencesPhysical as string[],
      dAlternativeEmotions: b.dAlternativeEmotions as string[],
      dAlternativeBehaviors: b.dAlternativeBehaviors as string[],
      reasoningDirection: b.reasoningDirection as string,
      taskType: (b.taskType as string) ?? 'original',
      sessionId: (b.sessionId as string) ?? null,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'behavioral-activations',
    entity: BehavioralActivation,
    auditEntity: 'behavioral_activation',
    sanitize: (b) => ({
      activity: b.activity as string,
      mastery: (b.mastery as number) ?? 0,
      pleasure: (b.pleasure as number) ?? 0,
      scheduledFor: b.scheduledFor ? new Date(b.scheduledFor as string) : null,
      completedAt: b.completedAt ? new Date(b.completedAt as string) : null,
      isCompleted: (b.isCompleted as boolean) ?? false,
      note: b.note as string,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'mood-logs',
    entity: MoodLog,
    auditEntity: 'mood_log',
    sanitize: (b) => ({
      loggedOn: b.loggedOn as string,
      mood: b.mood as number,
      energy: b.energy as number,
      anxiety: b.anxiety as number,
      sleep: b.sleep as number,
      note: b.note as string,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'problem-solving',
    entity: ProblemSolvingRecord,
    auditEntity: 'problem_solving_record',
    sanitize: (b) => ({
      solvedStep: (b.solvedStep as string) ?? 'S',
      situation: b.situation as string,
      optionsConsidered: b.optionsConsidered as string[],
      chosenSolution: b.chosenSolution as string,
      implementationStatus: (b.implementationStatus as string) ?? 'pending',
      implementationNote: b.implementationNote as string,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'relaxation',
    entity: RelaxationPracticeLog,
    auditEntity: 'relaxation_practice_log',
    sanitize: (b) => ({
      technique: b.technique as string,
      durationMin: (b.durationMin as number) ?? 10,
      practicedAt: b.practicedAt ? new Date(b.practicedAt as string) : new Date(),
      selfRatedRelief: b.selfRatedRelief as number,
      note: b.note as string,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'case-conceptualization',
    entity: CaseConceptualization,
    auditEntity: 'case_conceptualization',
    // Cong viec cua bac si — client khong sua duoc.
    allowClientWrite: false,
    sanitize: (b) => ({
      counselorId: b.counselorId as string,
      sessionId: (b.sessionId as string) ?? null,
      earlyExperiences: b.earlyExperiences as string,
      environmentalStressors: b.environmentalStressors as string[],
      coreBeliefs: b.coreBeliefs as string[],
      automaticThoughts: b.automaticThoughts as string[],
      physicalSymptoms: b.physicalSymptoms as string[],
      behavior: b.behavior as string[],
      feelingsEmotions: b.feelingsEmotions as string[],
      situation: b.situation as string,
      hypothesis: b.hypothesis as string,
      treatmentPlan: b.treatmentPlan as string[],
      culturalFit: b.culturalFit as string,
    }),
  });

  registerClinicalResource(dataSource, router, {
    path: 'problem-list',
    entity: ProblemListItem,
    auditEntity: 'problem_list_item',
    allowClientWrite: false,
    sanitize: (b) => ({
      item: b.item as string,
      priority: (b.priority as number) ?? 3,
      status: (b.status as string) ?? 'open',
      goalLinked: b.goalLinked as string,
      sessionId: (b.sessionId as string) ?? null,
      createdById: b.createdById as string,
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

  return router;
}
