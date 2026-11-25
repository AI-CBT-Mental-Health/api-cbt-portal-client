/**
 * Intake module — đánh giá ban đầu của client.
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
 * ## Vì sao không trả `phq9Score` qua query string nữa
 *
 * Trước đây `/client/counselors?phq9Score=17` lấy điểm từ query — tức là tin
 * client tự khai. Nay `counselors.routes.ts` đọc `client_intakes` server-side.
 */
import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { type Db } from '../../../database/db.js';
import { IntakeService } from '../application/IntakeService.js';
import { cacheInvalidate } from '../../../core/cache/index.js';

/** Mỗi giá trị PHQ-9 là 0-3; `.strict()` chặn key lạ để chặn payload rác. */
const phq9AnswersSchema = z
  .object({
    q1: z.coerce.number().int().min(0).max(3).optional(),
    q2: z.coerce.number().int().min(0).max(3).optional(),
    q3: z.coerce.number().int().min(0).max(3).optional(),
    q4: z.coerce.number().int().min(0).max(3).optional(),
    q5: z.coerce.number().int().min(0).max(3).optional(),
    q6: z.coerce.number().int().min(0).max(3).optional(),
    q7: z.coerce.number().int().min(0).max(3).optional(),
    q8: z.coerce.number().int().min(0).max(3).optional(),
    q9: z.coerce.number().int().min(0).max(3).optional(),
  })
  .strict();

const submitSchema = z.object({
  /**
   * Ưu tiên `answers` — server chấm lại. `phq9Score` chỉ là fallback cho client
   * cũ chưa gửi từng câu; service vẫn clamp về 0-27.
   */
  answers: phq9AnswersSchema.optional(),
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
  phq9Crisis: z.boolean().optional(),
  gad7Score: z.coerce.number().int().min(0).max(21).nullable().optional(),
  intakeText: z.string().max(4000).nullable().optional(),
  broadGoal: z.string().max(1000).nullable().optional(),
  operationalGoals: z.string().max(8000).nullable().optional(),
  lifestyle: z.string().max(8000).nullable().optional(),
  suitability: z.string().max(8000).nullable().optional(),
  ageGroup: z.string().max(32).nullable().optional(),
});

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

  /** POST /api/v1/intake — nộp (hoặc làm lại) đánh giá. */
  router.post(
    '/',
    roleGuard('client'),
    validate({ body: submitSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof submitSchema>;
      const clientId = req.user!.id;
      const intake = await ownService.submit(clientId, body);
      await cacheInvalidate(`counselors:match:ai:${clientId}:*`);
      res.status(201).json({ intake });
    }),
  );

  /**
   * GET /api/v1/intake/clients/:clientId — supervisor đọc đánh giá để duyệt.
   *
   * Trả 404 nếu client chưa làm đánh giá: đó là thông tin supervisor CẦN biết
   * (phải chờ đánh giá trước khi duyệt), không phải lỗi hệ thống.
   */
  router.get(
    '/clients/:clientId',
    roleGuard('supervisor', 'admin', 'therapist'),
    validate({ params: clientIdParamSchema }),
    asyncHandler(async (req, res) => {
      // `validate` parse thẳng vào `req.params` (không có `validatedParams`).
      const { clientId } = req.params as unknown as { clientId: string };
      const intake = await reviewService.findForReview(clientId);
      res.json({ intake });
    }),
  );

  return router;
}
