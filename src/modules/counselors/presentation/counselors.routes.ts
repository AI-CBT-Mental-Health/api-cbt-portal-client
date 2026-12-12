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
import { suggestPopulations, type MatchableCounselor } from '../../matching/domain/matcher.js';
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
  populations: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : (v ?? []))),
  specialtyNeeded: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : (v ?? []))),
  preferredFormat: z.string().max(32).optional(),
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
    // Tệp minh chứng do `<FileUpload scope="profile">` tải lên Cloudinary.
    // URL phải là tuyệt đối (http/https) để tránh ghi chuỗi lạ vào DB.
    credentialDocuments: z
      .array(
        z.object({
          id: z.string().max(255),
          name: z.string().max(255),
          url: z.string().url().max(1000),
          publicId: z.string().max(500),
          mime: z.string().max(120),
          size: z.number().int().min(0),
          width: z.number().int().min(0).optional(),
          height: z.number().int().min(0).optional(),
        }),
      )
      .max(30)
      .optional(),
    // Mẫu lịch rảnh hằng tuần. `weekday` theo `Date.getDay()` (0 = Chủ nhật).
    weeklyAvailability: z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6),
          startMinute: z.number().int().min(0).max(1439),
          durationMin: z.number().int().min(5).max(480),
        }),
      )
      .max(200)
      .optional(),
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
    credentialDocuments: p.credentialDocuments,
    weeklyAvailability: p.weeklyAvailability,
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

  /** GET /api/v1/counselors/match/ranked — gợi ý counselor theo 5P.
   *
   * Trước đây route này chấm điểm theo PHQ-9/GAD-7 (`rankCounselors`). Ranking
   * dựa trên thang điểm đã bị purge: endpoint giờ dùng CHUNG luồng
   * `recommendCounselors` với `/match/ai` trên formulation 5P đã lưu của client,
   * nên không còn sinh `matchScore` giả.
   *
   * Giữ nguyên tên/shape endpoint để client cũ không vỡ:
   * `counselors` (AI chọn, kèm `aiExplanation`), `otherCounselors`, `status`,
   * `specialtyNeeded`, `hasIntake`.
   *
   * Phạm vi: client chỉ xem của mình (`?clientId=` bị bỏ qua); therapist chỉ
   * client được gán; supervisor/admin xem mọi client (xem
   * `CounselorsService.assertTargetClientInScope`).
   */
  router.get(
    '/match/ranked',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    validate({ query: matchQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof matchQuerySchema> })
        .validatedQuery;
      const viewerRole = req.user!.role;
      const viewerId = req.user!.id;
      // Client xem của chính mình; staff xem client khác qua `?clientId=`.
      const targetClientId = viewerRole === 'client' || !q.clientId ? viewerId : q.clientId;

      // Kiểm tra phạm vi TRƯỚC khi đọc dữ liệu / gọi AI.
      await service.assertTargetClientInScope({ targetClientId, viewerId, viewerRole });

      const savedIntake = await intakeService.findLatestForMatching(targetClientId);
      const hasIntake = savedIntake !== null && savedIntake.completedAt !== null;

      // Cache key gom query + clientId vì declined filter và intake phụ thuộc user.
      const cacheKey = `counselors:match:${viewerRole}:${targetClientId}:${queryHash(q)}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const profiles = await service.listProfiles();
          // Mask identity theo viewer: therapist khác chỉ thấy mask, tự mình thấy full.
          const counselors: MatchableCounselor[] = profiles.map((p) => ({
            ...toPublicCounselor(p, viewerRole),
            id: p.id,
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
          }));

          // §6.2 Loại counselor client đã từ chối TRƯỚC khi gọi AI + limit.
          const declinedIds = new Set(await service.listDeclinedCounselorIds(targetClientId));
          const eligibleCounselors =
            declinedIds.size > 0 ? counselors.filter((c) => !declinedIds.has(c.id)) : counselors;

          const result = await recommendCounselors(
            eligibleCounselors,
            savedIntake,
            (input) => selectCounselors(input, { userId: targetClientId }),
          );

          return {
            status: result.status,
            counselors: result.counselors.slice(0, q.limit),
            otherCounselors: result.otherCounselors,
            specialtyNeeded: result.specialtyNeeded,
            populations:
              q.populations.length > 0
                ? q.populations
                : suggestPopulations(savedIntake?.intakeText ?? undefined, savedIntake?.ageGroup ?? undefined),
            excludedDeclinedCount: declinedIds.size,
            hasIntake,
          };
        },
        120, // 2 phut
      );
      res.json(data);
    }),
  );

  /** GET /api/v1/counselors/recommend-curricula — goi y curriculum phu hop.
   *
   * Không còn nhận điểm PHQ-9/GAD-7: mức độ nghiêm trọng lấy từ formulation 5P
   * đã lưu của client (nếu có) và chỉ dùng cho người xem được phép xem client đó.
   * Không có `severity` thì `recommendCurricula` vẫn trả theo chuyên môn/nhóm.
   */
  router.get(
    '/recommend-curricula',
    requireAuth,
    roleGuard('client', 'therapist', 'supervisor', 'admin'),
    validate({ query: matchQuerySchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof matchQuerySchema> })
        .validatedQuery;
      const viewerRole = req.user!.role;
      const viewerId = req.user!.id;
      const targetClientId = viewerRole === 'client' || !q.clientId ? viewerId : q.clientId;
      await service.assertTargetClientInScope({ targetClientId, viewerId, viewerRole });

      const savedIntake = await intakeService.findLatestForMatching(targetClientId);
      const severity = savedIntake?.formulation?.severity ?? null;
      const populations =
        q.populations.length > 0
          ? q.populations
          : (savedIntake?.formulation?.suggestedPopulations ?? []);

      // Curriculum recommendation phu thuoc query + formulation -> hash thanh key.
      const cacheKey = `counselors:recommend-curricula:${targetClientId}:${queryHash({ q, severity })}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const rows = (await service.listCurriculaWithSessions()) as unknown as Curriculum[];

          const recommendations = recommendCurricula(
            rows,
            {
              severity,
              populations,
              specialtyNeeded: q.specialtyNeeded,
              preferredFormat: q.preferredFormat,
              hasCrisis: savedIntake?.formulation?.riskAssessment.immediateDanger,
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
