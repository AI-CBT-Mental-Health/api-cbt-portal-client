import { Router } from 'express';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { selectCounselors } from '../../ai/application/aiService.js';
import {
  recommendCounselors,
  type RecommendationResult,
} from '../../matching/application/recommendCounselors.js';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { optionalAuth, requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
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
  cacheGet,
  cacheSet,
  cacheInvalidate,
  queryHash,
} from '../../../core/cache/index.js';
import { type Db } from '../../../database/db.js';
import { IntakeService } from '../../intake/application/IntakeService.js';
import { CounselorsService, type CounselorView } from '../application/CounselorsService.js';
import { RecommendationHistoryService } from '../../matching/application/RecommendationHistoryService.js';

const matchQuerySchema = z.object({
  /** Supervisor chỉ định client cần xem hội thoại. Client gửi lên bị bỏ qua. */
  clientId: z.string().max(64).optional(),
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
  /** GAD-7 (0-21). Nếu có thì mức nghiêm trọng đòi hỏi = max(PHQ-9, GAD-7). */
  gad7Score: z.coerce.number().int().min(0).max(21).optional(),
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
    fullName: z.string().min(2).max(255).optional(),
    email: z.string().email().max(255).optional(),
    phone: z.string().max(20).nullable().optional(),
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
 * `fullName`/`avatar`/`experience`/`nextAvailable` — tra entity tho se vỡ hết
 * các trang do. Day la adapter duy nhat giua 2 shape.
 *
 * `id` dung bang `userId` (khong phai `cp-*`) vi day la id ma FE giu va gui
 * trong URL `/counselors/:id` va trong `assignedCounselorId`. Tra ca hai de
 * client nao can ghi van DB van co `profileId`.
 */
function toPublicCounselor(
  p: CounselorView,
  viewerRole: Role | null = null,
): Record<string, unknown> {
  const raw = {
    id: p.id,
    profileId: p.profileId,
    userId: p.userId,
    fullName: p.fullName,
    // Biệt danh + mã định danh — tên hiển thị cho client.
    nickname: p.nickname,
    uniqueCode: p.uniqueCode,
    displayName: p.displayName,
    email: p.email,
    avatar: p.avatar,
    phone: p.phone,
    title: p.title,
    specialty: p.specialty,
    rating: p.rating,
    totalSessions: p.totalSessions,
    pricePerSession: p.pricePerSession,
    experience: p.experienceYears,
    bio: p.bio,
    approach: p.approach,
    languages: p.languages,
    certifications: p.certifications,
    nextAvailable: p.nextAvailableAt,
    education: p.education,
    populationSuitability: p.populationSuitability,
    crisisCompetent: p.crisisCompetent,
    maxSeverity: p.maxSeverity,
    treatmentModalities: p.treatmentModalities,
    sessionFormats: p.sessionFormats,
    location: p.location,
    responseTime: p.responseTime,
    courseCount: p.courseCount,
  };
  // `p.userId` luon co (khoa chinh entity), nen khong can null-check o day.
  return maskCounselorForAudience(raw, viewerRole);
}

export function createCounselorsRouter(db: Db): Router {
  const router = Router();
  const service = new CounselorsService(db);
  /** Đọc `client_intakes` để lấy điểm đánh giá thật thay vì tin query string. */
  const intakeService = new IntakeService(db, { mode: 'review' });
  const recommendationHistory = new RecommendationHistoryService(db);

  /** GET /api/v1/counselors — danh sach public. */
  router.get(
    '/',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const viewerRole = req.user?.role ?? null;
      if (req.query['page'] !== undefined) {
        const filters = z
          .object({
            page: z.coerce.number().int().min(1).max(1000000).default(1),
            limit: z.coerce.number().int().min(1).max(200).default(50),
            search: z.string().max(200).optional(),
            crisis: z.enum(['yes', 'no']).optional(),
            severity: z.enum(['mild', 'moderate', 'moderately-severe', 'severe']).optional(),
          })
          .parse(req.query);
        const result = await service.listProfilesPage({
          ...filters,
          crisis: filters.crisis === undefined ? undefined : filters.crisis === 'yes',
        });
        res.json({
          ...result,
          counselors: result.counselors.map((c) => toPublicCounselor(c, viewerRole)),
        });
        return;
      }
      // Cache key gom role vi response counselor duoc mask theo audience.
      // Mỗi role nhận cùng profile data, không phụ thuộc user id.
      // Anonymous: key 'public'. Client: key 'client:<id>'. Staff: key 'staff:<id>'.
      const viewerBucket = viewerRole ?? 'public';
      const cacheKey = `counselors:list:${queryHash({ v: viewerBucket, identityVersion: 3 })}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const counselors = await service.listProfiles();
          return {
            counselors: counselors.map((c) => toPublicCounselor(c, viewerRole)),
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
   * de tranh goi y lai nguoi do.
   *
   * THỨ TỰ: filter `declined` → rank → limit. Lọc trước khi limit để client
   * luôn nhận được đủ `limit` gợi ý (lọc sau sẽ làm thiếu).
   */
  router.get(
    '/match/ranked',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    validate({ query: matchQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof matchQuerySchema> })
        .validatedQuery;
      const viewerRole = (req.user!.role as Role | undefined) ?? null;
      const viewerId = req.user!.id ?? null;
      // Client xem hội thoại của chính mình; supervisor xem hội thoại client
      // khác để duyệt (qua `?clientId=`). Client gửi `clientId` bị bỏ qua.
      const targetClientId = viewerRole === 'client' || !q.clientId ? viewerId : q.clientId;

      // Cache key gom query + clientId vi declined filter phu thuoc user.
      // TTL thap (2m) vi ranking phu thuoc PHQ-9 (thay doi theo thoi gian)
      // va connection_request status co the cap nhap sau khi cache hit.
      const cacheKey = `counselors:match:${viewerRole}:${targetClientId}:${queryHash(q)}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const profiles = await service.listProfiles();
          // Ghep shape public voi truong tinh diem so: `rankCounselors` can
          // `specialty`/`populationSuitability`/..., UI can `fullName`/`avatar`.
          // `as MatchableCounselor` vi `toPublicCounselor` tra `Record<string, unknown>`
          // de an cac truong nullable, va `rankCounselors` chi can mot subset — ta
          // chi can dam bao cac field bat buoc (`id`, `specialty`) co mat.
          //
          // Mask identity theo viewer: therapist cung xem duoc mask cua therapist
          // khac, chi therapist tu xem chinh minh moi thay full.
          // `viewerRole`/`viewerId` khai bao o ngoai closure `cachedRead`.
          const counselors: MatchableCounselor[] = profiles.map(
            (p) =>
              ({
                ...toPublicCounselor(p, viewerRole),
                specialty: p.specialty ?? [],
                populationSuitability: p.populationSuitability ?? [],
                crisisCompetent: p.crisisCompetent,
                maxSeverity: p.maxSeverity ?? undefined,
                nextAvailable: p.nextAvailableAt,
                rating: Number(p.rating),
                pricePerSession: p.pricePerSession,
                courseCount: p.courseCount,
                treatmentModalities: p.treatmentModalities ?? [],
                sessionFormats: p.sessionFormats ?? [],
                experience: p.experienceYears,
              }) as MatchableCounselor,
          );

          // Điểm đánh giá lấy từ `client_intakes` — KHÔNG tin query string.
          //
          // Lý do: `?phq9Score=17` là do client tự khai, nên client có thể tự
          // khai điểm 0 để né bước đánh giá, và supervisor mất thông tin để
          // duyệt. Chỉ supervisor/admin được ghi đè qua `?phq9Score=` để xem
          // kịch bản "nếu ca nặng hơn thì sao" khi cân nhắc bác sĩ.
          const savedIntake = await intakeService.findByClientId(targetClientId);
          const isReviewViewer = viewerRole === 'supervisor' || viewerRole === 'admin';
          const effectivePhq9 =
            isReviewViewer && q.phq9Score !== undefined
              ? q.phq9Score
              : (savedIntake?.phq9Score ?? 0);
          const effectiveGad7 =
            isReviewViewer && q.gad7Score !== undefined
              ? q.gad7Score
              : (savedIntake?.gad7Score ?? 0);
          const effectiveCrisis =
            isReviewViewer && q.crisis !== undefined ? q.crisis : savedIntake?.phq9Crisis;
          const intakeText = q.intakeText ?? savedIntake?.intakeText ?? undefined;
          const ageGroup = q.ageGroup ?? savedIntake?.ageGroup ?? undefined;

          const specialtyNeeded =
            q.specialtyNeeded.length > 0
              ? q.specialtyNeeded
              : suggestSpecialty(effectivePhq9, intakeText);
          const populations =
            q.populations.length > 0 ? q.populations : suggestPopulations(intakeText, ageGroup);

          // §6.2 Exclude declined counselors for this client.
          // Query 1 lan cac counselorId ma clientId da decline; loai khoi list.
          // Note: counselor da duoc ASSIGN qua claim/reassign van hien (co the la
          // nguoi tot nhat cho case nay) — chi `declined` bi loai.
          //
          // THỨ TỰ QUAN TRỌNG: loại `declined` TRƯỚC khi rank + limit. Nếu
          // rank/limit trước rồi mới filter thì client có thể nhận về ít hơn
          // `limit` counselor (vd limit=5, 1 counselor đã decline → còn 4).
          const declinedIds = new Set(await service.listDeclinedCounselorIds(targetClientId));
          const eligibleCounselors =
            declinedIds.size > 0 ? counselors.filter((c) => !declinedIds.has(c.id)) : counselors;

          const ranked = rankCounselors(
            eligibleCounselors,
            {
              specialtyNeeded,
              phq9Score: effectivePhq9,
              gad7Score: effectiveGad7,
              crisis: effectiveCrisis,
              populations,
              preferredFormat: q.preferredFormat,
            },
            // Phải truyền `q.limit` — nếu bỏ trống, `rankCounselors` dùng
            // default 5 và `?limit=` của client bị bỏ qua hoàn toàn.
            q.limit,
          );

          // `concerns` / `penaltyTotal` là đánh giá nội bộ dành cho supervisor
          // và therapist khi duyệt. Gửi cho client sẽ vô tình ám chỉ bác sĩ
          // "không đủ chuyên môn" — gây lo lắng mà không giúp họ chọn.
          const canSeeConcerns =
            viewerRole === 'supervisor' || viewerRole === 'therapist' || viewerRole === 'admin';
          const serialized = ranked.map((c) => {
            const { concerns, penaltyTotal, requiresSupervision, breakdown, ...rest } = c;
            return canSeeConcerns
              ? { ...rest, concerns, penaltyTotal, requiresSupervision, breakdown }
              : { ...rest, breakdown };
          });

          return {
            counselors: serialized,
            specialtyNeeded,
            populations,
            excludedDeclinedCount: declinedIds.size,
            /**
             * Client chưa làm đánh giá thì chưa nên xem gợi ý — mọi thứ chỉ là
             * "đa chuyên môn". FE dùng cờ này để chặn và mời làm `/client/intake`
             * thay vì hiện danh sách chung chung.
             */
            hasIntake: savedIntake !== null && savedIntake.completedAt !== null,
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
          const rows = (await service.listCurriculaWithSessions()) as unknown as Curriculum[];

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

  router.get(
    '/match/ai',
    requireAuth,
    roleGuard('client'),
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.user!.id;
      const intake = await intakeService.findLatestForMatching(clientId);
      const profiles = await service.listProfiles();
      const declinedIds = new Set(await service.listDeclinedCounselorIds(clientId));
      const counselors = profiles
        .filter((p) => !declinedIds.has(p.id))
        .map((p) => ({
          ...toPublicCounselor(p, 'client'),
          id: p.id,
          specialty: p.specialty ?? [],
          populationSuitability: p.populationSuitability ?? [],
          crisisCompetent: p.crisisCompetent,
          maxSeverity: p.maxSeverity ?? undefined,
          treatmentModalities: p.treatmentModalities ?? [],
          sessionFormats: p.sessionFormats ?? [],
          experience: p.experienceYears,
        }));
      const key = `counselors:match:ai:${clientId}:${queryHash({
        intake: intake && {
          version: '5p-v1',
          completedAt: intake.completedAt ?? null,
          formulation: intake.formulation ?? null,
          ageGroup: intake.ageGroup ?? null,
        },
        counselors: counselors.map((c) => ({
          id: c.id,
          specialty: c.specialty,
          populationSuitability: c.populationSuitability,
          crisisCompetent: c.crisisCompetent,
          maxSeverity: c.maxSeverity,
          treatmentModalities: c.treatmentModalities,
          sessionFormats: c.sessionFormats,
          experience: c.experience,
        })),
      })}`;
      const cached = await cacheGet<{
        status: RecommendationResult<(typeof counselors)[number]>['status'];
        recommendations: Array<{ counselorId: string; explanation: string }>;
        specialtyNeeded: string[];
        recommendationRunId?: string;
        intakeVersionId?: string;
      }>(key);
      if (cached.hit && cached.value) {
        const currentById = new Map(counselors.map((c) => [c.id, c]));
        const recommendedIds = new Set(
          cached.value.recommendations.map((pick) => pick.counselorId),
        );
        res.json({
          status: cached.value.status,
          recommendationRunId: cached.value.recommendationRunId,
          intakeVersionId: intake?.versionId ?? null,
          counselors: cached.value.recommendations.flatMap((pick) => {
            const counselor = currentById.get(pick.counselorId);
            return counselor ? [{ ...counselor, aiExplanation: pick.explanation }] : [];
          }),
          otherCounselors: counselors.filter((c) => !recommendedIds.has(c.id)),
          specialtyNeeded: cached.value.specialtyNeeded,
        });
        return;
      }
      const result = await recommendCounselors(counselors, intake, (input) =>
        selectCounselors(input, { userId: clientId }),
      );
      let recommendationRunId: string | null = null;
      if (result.status !== 'ai_unavailable' && intake?.versionId) {
        const saved = await recommendationHistory.saveRun({
          clientId,
          intakeVersionId: intake.versionId,
          status: result.status === 'ready' ? 'ready' : 'no_match',
          specialtyNeeded: result.specialtyNeeded,
          counselors: result.counselors,
        });
        recommendationRunId = saved.recommendationRunId;
        await cacheSet(
          key,
          {
            status: result.status,
            recommendationRunId,
            intakeVersionId: intake.versionId,
            recommendations: result.counselors.map((counselor) => ({
              counselorId: counselor.id,
              explanation: counselor.aiExplanation,
            })),
            specialtyNeeded: result.specialtyNeeded,
          },
          86_400,
        );
      }
      res.json({ ...result, recommendationRunId, intakeVersionId: intake?.versionId ?? null });
    }),
  );

  /** GET /api/v1/counselors/:id */
  router.get(
    '/:id',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const viewerRole = req.user?.role ?? null;
      // Cache tách theo audience để không dùng nhầm response masked giữa role.
      const viewerBucket = viewerRole ?? 'public';
      const cacheKey = `counselor:${id}:${queryHash({ v: viewerBucket, identityVersion: 3 })}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const counselor = await service.findByUserOrProfileId(id);
          if (!counselor) throw AppError.notFound('counselor');
          return toPublicCounselor(counselor, viewerRole);
        },
        300, // 5 phut
      );
      res.json(data);
    }),
  );

  /** PATCH /api/v1/counselors/:id — counselor sua chinh ho, hoac admin/supervisor. */
  router.patch(
    '/:id',
    requireAuth,
    roleGuard('therapist', 'admin', 'supervisor'),
    validate({ body: updateProfileSchema }),
    asyncHandler(async (req, res) => {
      const user = req.user;
      const targetId = req.params.id as string;
      if (!user) throw AppError.forbidden();

      if (user.role === 'therapist' && user.id !== targetId) {
        throw AppError.forbidden('Chỉ được sửa hồ sơ của chính mình');
      }

      // Route doc nhan `userId` (id ma FE gui trong URL). Route ghi lai dung
      // khoa `counselor_profiles.id` nen phai tra lai — sua theo `userId`
      // se khong update dong nao.
      const target = await service.findProfileRowByUserId(targetId);
      if (!target) throw AppError.notFound('counselor');

      // Schema `.strict()` da loai truong la thay va con duoc gui, nen body
      // con la chinh la tap truong hop le. `req.body` khai bao la `any` trong
      // Express 5 nen phai ep qua kieu da validate, khong lan `any` vao DB.
      const { fullName, email, phone, ...profilePatch } = req.body as z.infer<
        typeof updateProfileSchema
      >;

      // User identity and counselor details are saved through one endpoint.
      const userPatch: Record<string, unknown> = {};
      if (fullName !== undefined) userPatch.fullName = fullName;
      if (email !== undefined) userPatch.email = email;
      if (phone !== undefined) userPatch.phone = phone;

      const { profileId, userId } = await service.updateProfile({
        targetUserId: targetId,
        profilePatch,
        userPatch,
      });

      // Write-through: invalidate toan bo cache lien quan den counselor.
      // Match key theo ca counselor:<id>:* (detail) va counselors:list:* / match:* (list).
      // Parallel de khong block response neu Redis slow.
      await Promise.all([
        cacheInvalidate(`counselor:${userId}:*`),
        cacheInvalidate(`counselor:${profileId}:*`),
        cacheInvalidate('counselors:list:*'),
        cacheInvalidate('counselors:match:*'),
        cacheInvalidate('counselors:recommend-curricula:*'),
      ]);

      const updated = await service.findByUserOrProfileId(userId);
      // Warm cache cho detail cua counselor vua sua (viewer = chinh no,
      // nen tra raw). Tranh GET detail lan sau phai miss.
      if (updated) {
        const fresh = toPublicCounselor(updated, user.role);
        // Warm key gom viewer bucket (chinh user dang sua).
        const warmKey = `counselor:${userId}:${queryHash({ v: user.role })}`;
        await cacheSet(warmKey, fresh, 300);
      }
      // Response counselor được phân quyền theo role của người sửa.
      res.json({ counselor: toPublicCounselor(updated!, user.role) });
    }),
  );

  /** DELETE /api/v1/counselors/:id — soft delete, chi admin. */
  router.delete(
    '/:id',
    roleGuard('admin'),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const { profileId, userId } = await service.softDeleteByKey(id);
      // Write-through: invalidate toan bo cache (list + detail + match).
      await Promise.all([
        cacheInvalidate(`counselor:${userId}:*`),
        cacheInvalidate(`counselor:${profileId}:*`),
        cacheInvalidate('counselors:list:*'),
        cacheInvalidate('counselors:match:*'),
        cacheInvalidate('counselors:recommend-curricula:*'),
      ]);
      res.status(204).send();
    }),
  );

  return router;
}
