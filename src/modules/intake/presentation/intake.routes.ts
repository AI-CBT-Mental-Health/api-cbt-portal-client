/**
 * Intake module — đánh giá ban đầu của client (luồng 5P).
 *
 * ## Ba route, ba vai trò
 *
 * - `GET /` — client đọc lại đánh giá của chính mình (để prefill wizard khi
 *   làm lại). Trả `intake: null` thay vì 404 để FE không cần try/catch.
 * - `POST /` — client nộp đánh giá. Đây là nguồn chân lý cho matcher và cho
 *   màn hình duyệt của supervisor.
 * - `GET /clients/:clientId` — supervisor/admin đọc đánh giá để DUYỆT bác sĩ.
 *   Route này dùng service ở chế độ `review`; instance `own` (dùng cho 2 route
 *   trên) sẽ ném 403 nếu bị gọi nhầm từ đây.
 *
 * ## Vì sao server tự sinh formulation
 *
 * Client gửi lên CÂU CHUYỆN tự do, không gửi kết luận lâm sàng. Server gọi
 * `formulateCase` (AI) để sinh formulation 5P rồi mới lưu. Nhờ vậy:
 *
 * - Client không thể tự khai "tôi không bị trầm cảm" để né bước đánh giá.
 * - Formulation luôn nhất quán với câu chuyện đã gửi.
 *
 * Zod `.strict()` chặn mọi field lạ (`answers`, `phq9Score`, `formulation`…)
 * — payload không hợp lệ bị từ chối ngay chứ không bị "bỏ qua field lạ".
 *
 * ## Vì sao `phq9Score` không còn nằm trong body
 *
 * Trước đây `/client/counselors?phq9Score=17` lấy điểm từ query — tức là tin
 * client tự khai. Nay `counselors.routes.ts` đọc `client_intakes` server-side.
 */
import { Router } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { type Db } from '../../../database/db.js';
import { clientProfiles } from '../../../database/drizzle/schema.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { IntakeService, type SafetyAnswer } from '../application/IntakeService.js';
import { cacheInvalidate } from '../../../core/cache/index.js';
import { formulateCase } from '../../ai/application/formulateCase.js';

/**
 * Nhóm tuổi — khớp `matcher.ts` (`adolescent` / `older` / còn lại là adult)
 * và `suggestPopulations()`.
 */
const AGE_GROUP_VALUES = ['adolescent', 'adult', 'older'] as const;

/** Câu trả lời an toàn — thiếu dữ kiện KHÔNG phải là "an toàn". */
const SAFETY_ANSWER_VALUES = ['no', 'yes', 'unsure'] as const;

const submitSchema = z
  .object({
    /** Bắt buộc: không có đồng ý thì không được chia sẻ thông tin. */
    consent: z.literal(true),
    /**
     * Câu chuyện tự do. 30 ký tự sau trim là ngưỡng tối thiểu để AI có đủ
     * dữ kiện; 4000 là trần cột `intake_text`.
     */
    intakeText: z.string().trim().min(30).max(4000),
    safetyAnswer: z.enum(SAFETY_ANSWER_VALUES),
    ageGroup: z.enum(AGE_GROUP_VALUES),
    broadGoal: z.string().max(1000).nullable().optional(),
    operationalGoals: z.string().max(8000).nullable().optional(),
    lifestyle: z.string().max(8000).nullable().optional(),
    suitability: z.string().max(8000).nullable().optional(),
  })
  .strict();

const clientIdParamSchema = z.object({ clientId: z.string().min(1).max(64) });

export function createIntakeRouter(db: Db): Router {
  const router = Router();
  /** Chỉ đọc/ghi intake của chính người đang đăng nhập. */
  const ownService = new IntakeService(db, { mode: 'own' });
  /** Đọc được intake của client khác — chỉ dùng ở route duyệt. */
  const reviewService = new IntakeService(db, { mode: 'review' });

  router.use(requireAuth);

  /** GET /api/v1/intake — intake của chính mình. */
  router.get(
    '/',
    roleGuard('client'),
    asyncHandler(async (req, res) => {
      const intake = await ownService.findByClientId(req.user!.id);
      res.json({ intake });
    }),
  );

  /**
   * POST /api/v1/intake — nộp (hoặc làm lại) đánh giá.
   *
   * Thứ tự cố ý:
   * 1. Validate payload (đã chặn field lạ ở tầng Zod).
   * 2. Gọi AI sinh formulation. **Fail → 503, KHÔNG lưu gì.** Không có
   *    fallback về điểm 0 hay formulation rỗng: bản ghi không có formulation
   *    là bản ghi không dùng được cho matcher, và ghi nó sẽ khiến client tưởng
   *    đã được đánh giá trong khi thực tế chưa.
   * 3. Chỉ khi có formulation mới ghi xuống DB.
   */
  router.post(
    '/',
    roleGuard('client'),
    clinicalLimiter,
    validate({ body: submitSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof submitSchema>;
      const clientId = req.user!.id;

      const formulation = await formulateCase(
        {
          intakeText: body.intakeText,
          broadGoal: body.broadGoal ?? null,
          operationalGoals: body.operationalGoals ?? null,
          lifestyle: body.lifestyle ?? null,
          suitability: body.suitability ?? null,
          ageGroup: body.ageGroup,
          safetyAnswer: body.safetyAnswer as SafetyAnswer,
        },
        { userId: clientId },
      );

      if (!formulation) {
        throw new AppError(
          ERROR_CODES.INTERNAL_ERROR,
          'Chưa tạo được đánh giá lâm sàng. Vui lòng thử lại sau.',
          { status: 503 },
        );
      }

      const intake = await ownService.submit(clientId, {
        intakeText: body.intakeText,
        // Truyền NGUYÊN (undefined khi client không gửi) để service phân biệt
        // được "không gửi" với "gửi rõ ràng là xoá" — nếu đổi thành `?? null`
        // thì lần nộp lại sẽ xoá mất mục tiêu đã khai.
        broadGoal: body.broadGoal,
        operationalGoals: body.operationalGoals,
        lifestyle: body.lifestyle,
        suitability: body.suitability,
        ageGroup: body.ageGroup,
        safetyAnswer: body.safetyAnswer as SafetyAnswer,
        consentRecordedAt: new Date().toISOString(),
        formulation,
      });

      await cacheInvalidate(`counselors:match:ai:${clientId}:*`);
      res.status(201).json({ intake });
    }),
  );

  /**
   * GET /api/v1/intake/clients/:clientId — supervisor đọc đánh giá để duyệt.
   *
   * Trả 404 nếu client chưa làm đánh giá: đó là thông tin supervisor CẦN biết
   * (phải chờ đánh giá trước khi duyệt), không phải lỗi hệ thống.
   *
   * ## Phạm vi của therapist
   *
   * Therapist CHỈ đọc được intake của client mình phụ trách. Nguồn sự thật là
   * `client_profiles.assigned_counselor_id` — cùng cột mà `connection-requests`
   * dùng làm single source of truth khi gán bác sĩ. Không có quan hệ thì
   * không có quyền đọc: intake chứa lời kể cá nhân của client, không phải dữ
   * liệu công khai.
   *
   * Supervisor và admin vẫn đọc được mọi intake — supervisor cần đọc để DUYỆT
   * bác sĩ (nghiệp vụ yêu cầu duyệt dựa trên bài đánh giá).
   */
  router.get(
    '/clients/:clientId',
    roleGuard('supervisor', 'admin', 'therapist'),
    validate({ params: clientIdParamSchema }),
    asyncHandler(async (req, res) => {
      // `validate` parse thẳng vào `req.params` (không có `validatedParams`).
      const { clientId } = req.params as unknown as { clientId: string };

      if (req.user!.role === 'therapist') {
        const [profile] = await db
          .select({ assignedCounselorId: clientProfiles.assignedCounselorId })
          .top(1)
          .from(clientProfiles)
          .where(
            and(
              eq(clientProfiles.userId, clientId),
              isNull(clientProfiles.deletedAt),
            ),
          );
        if (profile?.assignedCounselorId !== req.user!.id) {
          throw AppError.forbidden('Khách hàng không thuộc phạm vi phụ trách của bạn.');
        }
      }

      const intake = await reviewService.findForReview(clientId);
      res.json({ intake });
    }),
  );

  return router;
}
