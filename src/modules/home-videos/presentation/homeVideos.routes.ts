/**
 * Public + Admin routes cho `home_videos`.
 *
 * Mount tại:
 *  - GET  /api/v1/home-videos               → public, trả video đang published
 *  - GET  /api/v1/content-admin/home-videos → admin, trả row hiện tại cho form edit
 *  - POST /api/v1/content-admin/home-videos → admin, tạo/cập nhật video (upsert)
 *  - DELETE /api/v1/content-admin/home-videos → admin, soft-delete
 *
 * Lưu ý phân quyền:
 *  - Public GET: không auth (marketing, ai cũng xem được).
 *  - Admin endpoints: `requireAuth` + `roleGuard('admin', 'supervisor')` —
 *    giống với `contentAdmin.routes.ts` (supervisor cũng có thể edit nội dung
 *    marketing để giảm tải cho admin).
 *
 * ## Pha 2 — đã migrate sang Drizzle
 *
 * Tham số đầu tiên đổi từ `DataSource` (TypeORM) sang `Db` (Drizzle).
 * Vị trí tham số **không đổi** — đây là seam DI duy nhất của cả chiến lược.
 */
import { Router } from 'express';
import { z } from 'zod';

import { type Db } from '../../../database/db.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { HomeVideoService } from '../application/HomeVideoService.js';
import {
  isHomeVideoProvider,
  normalizeVideoUrl,
} from '../application/videoUrl.js';

/** Schema cho admin upsert. */
const upsertSchema = z
  .object({
    /** Optional — nếu truyền sẽ cập nhật row có id này; nếu không sẽ upsert. */
    id: z.string().min(1).max(64).optional(),
    title: z.string().max(255).nullable().optional(),
    durationLabel: z.string().max(100).nullable().optional(),
    provider: z.string().refine(isHomeVideoProvider, {
      message: 'provider phải là upload | youtube | vimeo',
    }),
    /** URL gốc (YouTube watch URL, Vimeo URL, hoặc Cloudinary URL cho upload). */
    src: z.string().min(1).max(500),
    /** URL ảnh thumbnail — admin upload qua /uploads hoặc để trống với youtube. */
    poster: z.string().min(1).max(500).optional(),
    posterPublicId: z.string().max(200).nullable().optional(),
    videoPublicId: z.string().max(200).nullable().optional(),
    published: z.boolean().default(true),
  })
  .strict();

export function createHomeVideosPublicRouter(db: Db): Router {
  const router = Router();
  const service = new HomeVideoService(db);

  /**
   * GET /home-videos — public, trả video đang published (hoặc null).
   * Cache 60s ở Redis (nếu bật) — nhưng ở MVP không cache để admin update
   * thấy ngay trên landing.
   */
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const video = await service.getPublished();
      res.json({ video });
    }),
  );

  return router;
}

export function createHomeVideosAdminRouter(db: Db): Router {
  const router = Router();
  const service = new HomeVideoService(db);
  const writer = roleGuard('admin', 'supervisor');

  /**
   * GET /home-videos — admin, lấy row hiện tại (kể cả soft-delete) cho form edit.
   * Trả về `{ video: HomeVideoDto | null }`. FE dùng null để hiển thị "chưa có".
   */
  router.get(
    '/',
    requireAuth,
    writer,
    asyncHandler(async (_req, res) => {
      const video = await service.getForAdmin();
      res.json({ video });
    }),
  );

  /**
   * POST /home-videos — admin, upsert. Vì landing chỉ có 1 video nên upsert
   * thay vì tạo mới hàng loạt. Validate URL theo provider ngay tại Zod refine
   * để tránh admin paste URL không hợp lệ.
   */
  router.post(
    '/',
    requireAuth,
    writer,
    clinicalLimiter,
    validate({ body: upsertSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof upsertSchema>;
      // `upsertSchema.provider` đã qua `refine(isHomeVideoProvider)` → Zod
      // narrow sẵn sang `HomeVideoProvider`, không cần assertion.
      const provider = body.provider;

      // 1. Chuẩn hoá URL + lấy default poster (chỉ áp dụng cho youtube).
      const normalized = normalizeVideoUrl(provider, body.src);
      if (!normalized) {
        throw AppError.validation(
          { provider, src: body.src },
          `URL không hợp lệ với provider "${provider}"`,
        );
      }

      // 2. Poster: nếu admin không truyền → dùng defaultPoster (YouTube/Vimeo).
      //    Với upload, defaultPoster = '' → bắt buộc admin upload poster riêng.
      const poster = body.poster ?? normalized.defaultPoster;
      if (typeof poster !== 'string' || poster.length === 0) {
        throw AppError.validation(
          { provider },
          'Provider này không cung cấp thumbnail tự động — admin phải upload poster riêng',
        );
      }

      const saved = await service.upsert({
        id: body.id,
        title: body.title ?? null,
        durationLabel: body.durationLabel ?? null,
        provider,
        src: normalized.src,
        poster,
        posterPublicId: body.posterPublicId ?? null,
        videoPublicId: body.videoPublicId ?? null,
        published: body.published,
      });
      res.status(201).json({ video: saved });
    }),
  );

  /**
   * DELETE /home-videos — admin, soft-delete row hiện tại.
   * Không cần :id vì chỉ có 1 row active.
   */
  router.delete(
    '/',
    requireAuth,
    writer,
    clinicalLimiter,
    asyncHandler(async (_req, res) => {
      const result = await service.softDeleteCurrent();
      res.json({ success: true, ...result });
    }),
  );

  return router;
}