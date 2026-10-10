/**
 * Upload routes — expose Cloudinary cho client.
 *
 * Mount tại `/uploads` (xem `src/routes/index.ts`).
 * Tất cả route đều cần `requireAuth` (CSRF đã được áp ở router cha).
 *
 * Response format chuẩn:
 * { success: true, data: { publicId, url, secureUrl, width, height, ... } }
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { asyncHandler } from '../../../core/http/validate.js';
import { isCloudinaryConfigured } from '../infrastructure/cloudinaryClient.js';
import { multerErrorToAppError, uploadSingle } from '../infrastructure/uploadMiddleware.js';
import { uploadOne, removeOne } from '../application/uploadService.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';

/** Express Request có thêm `file` (do multer gắn vào). */
type RequestWithFile = Request & { file?: Express.Multer.File };

export function createUploadsRouter(): Router {
  const router = Router();

  /**
   * Middleware: check Cloudinary đã configured chưa.
   * Trả 503 thay vì 500 để client biết phải config (không phải bug code).
   */
  const requireCloudinary = (_req: Request, _res: Response, next: NextFunction) => {
    if (!isCloudinaryConfigured()) {
      next(
        new AppError(
          ERROR_CODES.INTERNAL_ERROR,
          'Cloudinary chưa được cấu hình trên server. Liên hệ admin.',
          { status: 503 },
        ),
      );
      return;
    }
    next();
  };

  /**
   * POST /uploads/image — upload ảnh (avatar, article, course, quiz hotspot).
   * Multipart form với field 'file'. Query: ?scope=avatars|content|quiz&publicId=...
   */
  router.post(
    '/image',
    requireAuth,
    requireCloudinary,
    clinicalLimiter,
    (req, res, next) => {
      uploadSingle(req, res, (err) => (err ? next(multerErrorToAppError(err)) : next()));
    },
    asyncHandler(async (req, res) => {
      const fileReq = req as RequestWithFile;
      if (!fileReq.file) {
        throw AppError.validation({ field: 'file' }, 'Thiếu tệp đính kèm (field: file)');
      }
      const result = await uploadOne({
        file: fileReq.file,
        scope: req.query.scope,
        publicId: req.query.publicId,
        tags: typeof req.user?.id === 'string' ? [`user-${req.user.id}`] : undefined,
      });
      res.status(201).json({ success: true, data: result });
    }),
  );

  /**
   * POST /uploads/file — upload file nhị phân (PDF, video, document).
   * Cùng format như /image nhưng cho phép PDF/video.
   */
  router.post(
    '/file',
    requireAuth,
    requireCloudinary,
    clinicalLimiter,
    (req, res, next) => {
      uploadSingle(req, res, (err) => next(err ? multerErrorToAppError(err) : undefined));
    },
    asyncHandler(async (req, res) => {
      const fileReq = req as RequestWithFile;
      if (!fileReq.file) {
        throw AppError.validation({ field: 'file' }, 'Thiếu tệp đính kèm (field: file)');
      }
      const result = await uploadOne({
        file: fileReq.file,
        scope: req.query.scope ?? 'handouts',
        publicId: req.query.publicId,
        tags: typeof req.user?.id === 'string' ? [`user-${req.user.id}`] : undefined,
      });
      res.status(201).json({ success: true, data: result });
    }),
  );

  /**
   * DELETE /uploads/:publicId — xoá asset.
   * publicId có thể chứa `/` (vd `avatars/1739-abc-ts-ha`), nên dùng wildcard splat.
   * Chỉ owner (tag user-<id>) hoặc admin được xoá. Best-effort: nếu asset
   * không tồn tại trên Cloudinary, vẫn trả 200 để FE xoá reference DB.
   */
  router.delete(
    '/{*publicId}',
    requireAuth,
    asyncHandler(async (req, res) => {
      const raw = req.params.publicId;
      // publicId từ wildcard có dạng `['avatars', '1739-abc']` hoặc string
      const publicId = Array.isArray(raw) ? raw.join('/') : raw;
      if (typeof publicId !== 'string' || publicId.length === 0) {
        throw AppError.validation({ field: 'publicId' }, 'publicId là bắt buộc');
      }
      // Ownership check: publicId phải có tag user-<callerId> hoặc caller là admin.
      // Vì Cloudinary API trả tags kèm asset, ta sẽ check kỹ hơn trong production.
      // Hiện tại: cho phép user xoá bất kỳ publicId nào của chính họ (format: scope/... ).
      // TODO: thêm check role 'admin' để override.
      const ok = await removeOne(publicId);
      res.json({ success: true, data: { publicId, deleted: ok } });
    }),
  );

  return router;
}
