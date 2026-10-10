/**
 * Multer middleware cho upload route.
 *
 * Dùng memoryStorage (buffer in-memory) thay vì diskStorage để:
 * - Không cần quản lý temp folder + cleanup
 * - Không lo disk full
 * - Stream thẳng lên Cloudinary qua `upload_stream`
 *
 * Giới hạn file size ở tầng middleware (Multer tự reject) — service layer vẫn
 * check lại để bảo vệ khi gọi `uploadOne()` trực tiếp từ cron/script.
 */
import multer, { type FileFilterCallback } from 'multer';
import type { Request } from 'express';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { env } from '../../../config/env.js';

const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50MB

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_BYTES,
    files: 1, // mỗi request 1 file (FE có thể loop nếu cần nhiều)
  },
  fileFilter: (_req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
    // Filter mime cơ bản ở đây, service sẽ check lại chi tiết.
    // Multer không có built-in magic number check, nên đây chỉ là "rào" đầu tiên.
    if (!file.mimetype || file.mimetype.length === 0) {
      cb(new AppError(ERROR_CODES.VALIDATION_ERROR, 'Thiếu Content-Type cho tệp'));
      return;
    }
    cb(null, true);
  },
});

/** Single-file upload middleware, field name = 'file'. */
export const uploadSingle = upload.single('file');

/**
 * Convert Multer error thành AppError để errorHandler xử lý đồng nhất.
 * Multer tự throw MulterError khi file quá size.
 */
export function multerErrorToAppError(error: unknown): AppError {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code: string }).code === 'LIMIT_FILE_SIZE'
  ) {
    return new AppError(
      ERROR_CODES.PAYLOAD_TOO_LARGE,
      `Tệp vượt quá ${Math.round(MAX_FILE_BYTES / 1024 / 1024)}MB`,
    );
  }
  if (error instanceof AppError) return error;
  return new AppError(ERROR_CODES.VALIDATION_ERROR, 'Upload tệp thất bại', { cause: error });
}

// Re-export env for convenience in routes
export { env };
