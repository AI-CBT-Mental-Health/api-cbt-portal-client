import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { CounselorProfile } from '../../../database/entities/index.js';
import {
  rankCounselors,
  suggestPopulations,
  suggestSpecialty,
  type MatchableCounselor,
} from '../../matching/domain/matcher.js';
import { recommendCurricula, type Curriculum } from '../../treatment/domain/curriculum.js';

const matchQuerySchema = z.object({
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
  crisis: z.coerce.boolean().optional(),
  populations: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : (v ?? []))),
  specialtyNeeded: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : (v ?? []))),
  preferredFormat: z.string().max(32).optional(),
  intakeText: z.string().max(4000).optional(),
  ageGroup: z.string().max(32).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(5),
});

export function createCounselorsRouter(dataSource: DataSource): Router {
  const router = Router();
  const profileRepo = dataSource.getRepository(CounselorProfile);

  /** GET /api/v1/counselors — danh sach public. */
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const counselors = await profileRepo.find();
      res.json({ counselors });
    }),
  );

  /** GET /api/v1/counselors/match/ranked — xep hang theo 7 trong so. */
  router.get(
    '/match/ranked',
    validate({ query: matchQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof matchQuerySchema> })
        .validatedQuery;

      const profiles = await profileRepo.find();
      const counselors: MatchableCounselor[] = profiles.map((p) => ({
        id: p.id,
        specialty: p.specialty ?? [],
        populationSuitability: p.populationSuitability ?? [],
        crisisCompetent: p.crisisCompetent,
        maxSeverity: p.maxSeverity ?? undefined,
        nextAvailable: p.nextAvailableAt ? p.nextAvailableAt.toISOString() : null,
        rating: Number(p.rating),
        pricePerSession: p.pricePerSession,
        courseCount: p.courseCount,
        treatmentModalities: p.treatmentModalities ?? [],
        sessionFormats: p.sessionFormats ?? [],
        experience: p.experienceYears,
      }));

      const specialtyNeeded =
        q.specialtyNeeded.length > 0
          ? q.specialtyNeeded
          : suggestSpecialty(q.phq9Score ?? 0, q.intakeText);
      const populations =
        q.populations.length > 0 ? q.populations : suggestPopulations(q.intakeText, q.ageGroup);

      const ranked = rankCounselors(
        counselors,
        {
          specialtyNeeded,
          phq9Score: q.phq9Score,
          crisis: q.crisis,
          populations,
          preferredFormat: q.preferredFormat,
        },
        q.limit,
      );

      res.json({ counselors: ranked, specialtyNeeded, populations });
    }),
  );

  /** GET /api/v1/counselors/recommend-curricula — goi y curriculum phu hop. */
  router.get(
    '/recommend-curricula',
    validate({ query: matchQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof matchQuerySchema> })
        .validatedQuery;
      const curriculumRepo = dataSource.getRepository('treatment_curricula');
      const rows = (await curriculumRepo.find({ relations: { sessions: true } })) as unknown as
        Curriculum[];

      const recommendations = recommendCurricula(
        rows,
        {
          phq9Score: q.phq9Score,
          populations: q.populations,
          specialtyNeeded: q.specialtyNeeded,
          preferredFormat: q.preferredFormat,
          hasCrisis: q.crisis,
        },
        q.limit,
      );

      res.json({ recommendations });
    }),
  );

  /** GET /api/v1/counselors/:id */
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const counselor = await profileRepo.findOne({ where: { id: req.params.id as string } });
      if (!counselor) throw AppError.notFound('counselor');
      res.json(counselor);
    }),
  );

  /** PATCH /api/v1/counselors/:id — counselor sua chinh ho, hoac admin/supervisor. */
  router.patch(
    '/:id',
    roleGuard('therapist', 'admin', 'supervisor'),
    asyncHandler(async (req, res) => {
      const user = req.user;
      const targetId = req.params.id as string;
      if (!user) throw AppError.forbidden();

      if (user.role === 'therapist' && user.id !== targetId) {
        throw AppError.forbidden('Chi sua duoc ho so cua chinh minh');
      }

      const allowed = [
        'title',
        'bio',
        'approach',
        'pricePerSession',
        'location',
        'responseTime',
        'nextAvailableAt',
        'specialty',
        'languages',
        'certifications',
        'education',
        'populationSuitability',
        'treatmentModalities',
        'sessionFormats',
        'crisisCompetent',
        'maxSeverity',
      ] as const;

      const patch: Record<string, unknown> = {};
      for (const key of allowed) {
        if (req.body[key] !== undefined) patch[key] = req.body[key];
      }
      if (Object.keys(patch).length === 0) {
        throw AppError.validation({}, 'Khong co truong nao de cap nhat');
      }

      await profileRepo.update({ id: targetId }, patch);
      const updated = await profileRepo.findOne({ where: { id: targetId } });
      res.json(updated);
    }),
  );

  /** DELETE /api/v1/counselors/:id — soft delete, chi admin. */
  router.delete(
    '/:id',
    roleGuard('admin'),
    asyncHandler(async (req, res) => {
      const result = await profileRepo.softDelete({ id: req.params.id as string });
      if (!result.affected) throw AppError.notFound('counselor');
      res.status(204).send();
    }),
  );

  return router;
}
