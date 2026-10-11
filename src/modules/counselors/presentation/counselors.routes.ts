import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { ConnectionRequest, CounselorProfile, User } from '../../../database/entities/index.js';
import type { Role } from '../../../config/constants.js';
import {
  rankCounselors,
  suggestPopulations,
  suggestSpecialty,
  type MatchableCounselor,
} from '../../matching/domain/matcher.js';
import { recommendCurricula, type Curriculum } from '../../treatment/domain/curriculum.js';
import { maskCounselorForAudience } from '../../../core/format/identityMask.js';
import {
  cachedRead,
  cacheSet,
  cacheInvalidate,
  queryHash,
} from '../../../core/cache/index.js';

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

/**
 * Truong duoc phep sua cua ho so counselor.
 *
 * Truoc day route loc bang allowlist roi gan thang `req.body[key]` — `req.body`
 * la `any` nen gia tri khong duoc kiem tra kieu, mot so truong boolean lai
 * nhan duoc chuoi "true". Schema ben duoi vua chan kieu sai vua gioi han do dai
 * nhu cac route khac.
 */
const updateProfileSchema = z
  .object({
    // Hai truong nay nam tren `users` chu khong phai `counselor_profiles`, nhung
    // FE sua ho so trong 1 form duy nhat nen schema gom chung va route tach
    // ra ghi 2 bang trong 1 transaction.
    fullName: z.string().min(1).max(255).optional(),
    email: z.string().email().max(255).optional(),
    title: z.string().min(1).max(120).optional(),
    bio: z.string().max(4000).optional(),
    approach: z.string().max(4000).optional(),
    pricePerSession: z.number().min(0).max(100_000_000).optional(),
    location: z.string().max(200).optional(),
    responseTime: z.string().max(120).optional(),
    nextAvailableAt: z.coerce.date().nullable().optional(),
    specialty: z.array(z.string().max(120)).max(50).optional(),
    languages: z.array(z.string().max(64)).max(20).optional(),
    certifications: z.array(z.string().max(200)).max(20).optional(),
    // `simple-json`: mang object, khop `CounselorProfile.education`.
    education: z
      .array(
        z.object({
          year: z.number().int().min(1900).max(2200),
          degree: z.string().max(200),
          institution: z.string().max(200),
        }),
      )
      .max(20)
      .optional(),
    populationSuitability: z.array(z.string().max(64)).max(20).optional(),
    treatmentModalities: z.array(z.string().max(64)).max(20).optional(),
    sessionFormats: z.array(z.string().max(64)).max(20).optional(),
    crisisCompetent: z.boolean().optional(),
    maxSeverity: z.string().max(32).optional(),
  })
  .strict();

/**
 * Shape public cua 1 tham van vien.
 *
 * Entity `CounselorProfile` luu phan chuyen bien (kinh nghiem la
 * `experienceYears`, lich trong la `nextAvailableAt`) va tro toi user qua
 * `userId`. Giao dien marketing lai hien thi ten/anh tren theo kieu
 * `fullName`/`avatar`/`experience`/`nextAvailable` — trả entity tho se vỡ hết
 * các trang do. Day la adapter duy nhat giua 2 shape.
 *
 * `id` dung bang `userId` (khong phai `cp-*`) vi day la id ma FE giu va gui
 * trong URL `/counselors/:id` va trong `assignedCounselorId`. Tra ca hai de
 * client nao can ghi van DB van co `profileId`.
 */
function toPublicCounselor(
  p: CounselorProfile,
  viewerRole: Role | null = null,
  viewerId: string | null = null,
): Record<string, unknown> {
  const raw = {
    id: p.userId,
    profileId: p.id,
    userId: p.userId,
    fullName: p.user?.fullName ?? null,
    email: p.user?.email ?? null,
    avatar: p.user?.avatar ?? null,
    phone: p.user?.phone ?? null,
    title: p.title,
    specialty: p.specialty ?? [],
    rating: Number(p.rating),
    totalSessions: p.totalSessions,
    pricePerSession: p.pricePerSession,
    experience: p.experienceYears,
    bio: p.bio,
    approach: p.approach,
    languages: p.languages ?? [],
    certifications: p.certifications ?? [],
    nextAvailable: p.nextAvailableAt ? p.nextAvailableAt.toISOString() : null,
    education: p.education ?? [],
    populationSuitability: p.populationSuitability ?? [],
    crisisCompetent: p.crisisCompetent,
    maxSeverity: p.maxSeverity,
    treatmentModalities: p.treatmentModalities ?? [],
    sessionFormats: p.sessionFormats ?? [],
    location: p.location,
    responseTime: p.responseTime,
    courseCount: p.courseCount,
  };
  // `p.userId` luon co (khoa chinh entity), nen khong can null-check o day.
  return maskCounselorForAudience(raw, viewerRole, viewerId, p.userId);
}

export function createCounselorsRouter(dataSource: DataSource): Router {
  const router = Router();
  const profileRepo = dataSource.getRepository(CounselorProfile);

  /** GET /api/v1/counselors — danh sach public. */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const viewerRole = req.user?.role ?? null;
      const viewerId = req.user?.id ?? null;
      // Cache key gom role + id vi response duoc mask theo viewer.
      // Anonymous: key 'public'. Client: key 'client:<id>'. Staff: key 'staff:<id>'.
      const viewerBucket = viewerId
        ? `${viewerRole ?? 'user'}:${viewerId}`
        : 'public';
      const cacheKey = `counselors:list:${queryHash({ v: viewerBucket })}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const counselors = await profileRepo.find({ relations: { user: true } });
          return {
            counselors: counselors.map((c) => toPublicCounselor(c, viewerRole, viewerId)),
          };
        },
        600, // 10 phut
      );
      res.json(data);
    }),
  );

  /** GET /api/v1/counselors/match/ranked — xep hang theo 7 trong so.
   *
   * Phase 6 (§6.2): loai bo counselor ma client da tung tu choi (status='declined')
   * de tranh goi y lai nguoi do. Ap dung ngay sau khi rank de khong anh huong
   * thu tu va `limit` — rank rong, roi moi filter declined.
   */
  router.get(
    '/match/ranked',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    validate({ query: matchQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof matchQuerySchema> })
        .validatedQuery;
      const clientId = req.user!.id;

      // Cache key gom query + clientId vi declined filter phu thuoc user.
      // TTL thap (2p) vi ranking phu thuoc PHQ-9 (thay doi theo thoi gian)
      // va connection_request status co the cap nhap sau khi cache hit.
      const cacheKey = `counselors:match:${clientId}:${queryHash(q)}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const profiles = await profileRepo.find({ relations: { user: true } });
          // Ghep shape public voi truong tinh diem so: `rankCounselors` can
          // `specialty`/`populationSuitability`/..., UI can `fullName`/`avatar`.
          // `as MatchableCounselor` vi `toPublicCounselor` tra `Record<string, unknown>`
          // de an cac truong nullable, va `rankCounselors` chi can mot subset — ta
          // chi can dam bao cac field bat buoc (`id`, `specialty`) co mat.
          //
          // Mask identity theo viewer: therapist cung xem duoc mask cua therapist
          // khac, chi therapist tu xem chinh minh moi thay full.
          const viewerRole = (req.user!.role as Role | undefined) ?? null;
          const viewerId = req.user!.id ?? null;
          const counselors: MatchableCounselor[] = profiles.map(
            (p) =>
              ({
                ...toPublicCounselor(p, viewerRole, viewerId),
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
              }) as MatchableCounselor,
          );

          const specialtyNeeded =
            q.specialtyNeeded.length > 0
              ? q.specialtyNeeded
              : suggestSpecialty(q.phq9Score ?? 0, q.intakeText);
          const populations =
            q.populations.length > 0 ? q.populations : suggestPopulations(q.intakeText, q.ageGroup);

          const ranked = rankCounselors(counselors, {
            specialtyNeeded,
            phq9Score: q.phq9Score,
            crisis: q.crisis,
            populations,
            preferredFormat: q.preferredFormat,
          });

          // §6.2 Exclude declined counselors for this client.
          // Query 1 lan cac counselorId ma clientId da decline; loai khoi list.
          // Note: counselor da duoc ASSIGN qua claim/reassign van hien (co the la
          // nguoi tot nhat cho case nay) — chi `declined` bi loai.
          const declinedRows = await dataSource
            .getRepository(ConnectionRequest)
            .createQueryBuilder('cr')
            .select('DISTINCT cr.counselor_id', 'counselorId')
            .where('cr.client_id = :cid', { cid: clientId })
            .andWhere("cr.status = 'declined'")
            .getRawMany<{ counselorId: string }>();
          const declinedIds = new Set(declinedRows.map((r) => r.counselorId));
          const filtered =
            declinedIds.size > 0
              ? ranked.filter((c) => !declinedIds.has(c.id))
              : ranked;

          return {
            counselors: filtered,
            specialtyNeeded,
            populations,
            excludedDeclinedCount: declinedIds.size,
          };
        },
        120, // 2 phut
      );
      res.json(data);
    }),
  );

  /** GET /api/v1/counselors/recommend-curricula — goi y curriculum phu hop. */
  router.get(
    '/recommend-curricula',
    validate({ query: matchQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof matchQuerySchema> })
        .validatedQuery;
      // Curriculum recommendation phu thuoc query params -> hash query thanh key.
      // TTL thap (5p) vi ranking phu thuoc PHQ-9 score (thay doi theo thoi gian).
      const cacheKey = `counselors:recommend-curricula:${queryHash(q)}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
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

          return { recommendations };
        },
        300, // 5 phut
      );
      res.json(data);
    }),
  );

  /** GET /api/v1/counselors/:id */
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const viewerRole = req.user?.role ?? null;
      const viewerId = req.user?.id ?? null;
      // Cache key gom id + viewer vi response duoc mask theo viewer.
      const viewerBucket = viewerId ?? 'public';
      const cacheKey = `counselor:${id}:${queryHash({ v: viewerBucket })}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const counselor = await profileRepo.findOne({
            where: { userId: id },
            relations: { user: true },
          });
          const fallback =
            counselor ??
            (await profileRepo.findOne({ where: { id }, relations: { user: true } }));
          if (!fallback) throw AppError.notFound('counselor');
          return toPublicCounselor(fallback, viewerRole, viewerId);
        },
        300, // 5 phut
      );
      res.json(data);
    }),
  );

  /** PATCH /api/v1/counselors/:id — counselor sua chinh ho, hoac admin/supervisor. */
  router.patch(
    '/:id',
    roleGuard('therapist', 'admin', 'supervisor'),
    validate({ body: updateProfileSchema }),
    asyncHandler(async (req, res) => {
      const user = req.user;
      const targetId = req.params.id as string;
      if (!user) throw AppError.forbidden();

      if (user.role === 'therapist' && user.id !== targetId) {
        throw AppError.forbidden('Chi sua duoc ho so cua chinh minh');
      }

      // Route doc nhan `userId` (id ma FE gui trong URL). Route ghi lai dung
      // khoa `counselor_profiles.id` nen phai tra lai — sua theo `userId`
      // se khong update dong nao.
      const target = await profileRepo.findOne({ where: { userId: targetId } });
      if (!target) throw AppError.notFound('counselor');

      // Schema `.strict()` da loai truong la thay va con duoc gui, nen body
      // con la chinh la tap truong hop le. `req.body` khai bao la `any` trong
      // Express 5 nen phai ep qua kieu da validate, khong lan `any` vao DB.
      const { fullName, email, ...profilePatch } = req.body as z.infer<typeof updateProfileSchema>;

      // `fullName`/`email` nam tren bang `users`, khong phai `counselor_profiles`.
      // Ke chung vo schema `.strict()` o tren de FE chi can mot endpoint.
      const userPatch: Record<string, unknown> = {};
      if (fullName !== undefined) userPatch.fullName = fullName;
      if (email !== undefined) userPatch.email = email;

      if (Object.keys(profilePatch).length === 0 && Object.keys(userPatch).length === 0) {
        throw AppError.validation({}, 'Khong co truong nao de cap nhat');
      }

      await dataSource.transaction(async (manager) => {
        if (Object.keys(userPatch).length > 0) {
          await manager.getRepository(User).update({ id: target.userId }, userPatch);
        }
        if (Object.keys(profilePatch).length > 0) {
          await manager.getRepository(CounselorProfile).update({ id: target.id }, profilePatch);
        }
      });

      // Write-through: invalidate toan bo cache lien quan den counselor.
      // Match key theo ca counselor:<id>:* (detail) va counselors:list:* / match:* (list).
      // Parallel de khong block response neu Redis slow.
      await Promise.all([
        cacheInvalidate(`counselor:${target.userId}:*`),
        cacheInvalidate(`counselor:${target.id}:*`),
        cacheInvalidate('counselors:list:*'),
        cacheInvalidate('counselors:match:*'),
        cacheInvalidate('counselors:recommend-curricula:*'),
      ]);

      const updated = await profileRepo.findOne({
        where: { id: target.id },
        relations: { user: true },
      });
      // Warm cache cho detail cua counselor vua sua (viewer = chinh no,
      // nen tra raw). Tranh GET detail lan sau phai miss.
      if (updated) {
        const fresh = toPublicCounselor(updated, user.role, user.id);
        // Warm key gom viewer bucket (chinh user dang sua).
        const warmKey = `counselor:${target.userId}:${queryHash({ v: `${user.role}:${user.id}` })}`;
        await cacheSet(warmKey, fresh, 300);
      }
      // Response tu dong duoc mask theo viewer; neu therapist tu sua ho so
      // minh (viewerId === targetId) helper tra raw nen form khong bi mat data.
      res.json({ counselor: toPublicCounselor(updated!, user.role, user.id) });
    }),
  );

  /** DELETE /api/v1/counselors/:id — soft delete, chi admin. */
  router.delete(
    '/:id',
    roleGuard('admin'),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const target =
        (await profileRepo.findOneBy({ userId: id })) ?? (await profileRepo.findOneBy({ id }));
      if (!target) throw AppError.notFound('counselor');

      const result = await profileRepo.softDelete({ id: target.id });
      if (!result.affected) throw AppError.notFound('counselor');
      // Write-through: invalidate toan bo cache (list + detail + match).
      await Promise.all([
        cacheInvalidate(`counselor:${target.userId}:*`),
        cacheInvalidate(`counselor:${target.id}:*`),
        cacheInvalidate('counselors:list:*'),
        cacheInvalidate('counselors:match:*'),
        cacheInvalidate('counselors:recommend-curricula:*'),
      ]);
      res.status(204).send();
    }),
  );

  return router;
}
