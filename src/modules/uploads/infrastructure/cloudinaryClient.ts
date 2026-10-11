/**
 * Cloudinary SDK wrapper.
 *
 * Cấu hình 1 lần lúc import module (singleton). Mọi module khác dùng
 * `cloudinary.v2` qua các helper bên dưới để:
 * - Ẩn chi tiết SDK khỏi application layer
 * - Thêm logging + error mapping tập trung
 * - Dễ test/mock (chỉ cần mock helper, không mock cả SDK)
 */
import { v2 as cloudinary, type UploadApiErrorResponse, type UploadApiResponse } from 'cloudinary';
import { env } from '../../../config/env.js';
import { logger } from '../../../core/logger/logger.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';

/** Check xem credentials đã được config thật chưa (không phải placeholder). */
function isPlaceholderCredentials(): boolean {
  return (
    env.CLOUDINARY_CLOUD_NAME === 'placeholder-cloud' ||
    env.CLOUDINARY_API_KEY === 'placeholder-key' ||
    env.CLOUDINARY_API_SECRET === 'placeholder-secret'
  );
}

let configured = false;

/** Lazy init: chỉ thực sự gọi `cloudinary.config` khi có credentials thật. */
function ensureConfigured(): void {
  if (configured) return;
  if (isPlaceholderCredentials()) {
    // Cho phép app khởi động bình thường. Upload endpoint sẽ tự trả 503.
    logger.warn(
      'Cloudinary credentials chưa được cấu hình (đang dùng placeholder). ' +
        'Endpoint upload sẽ trả lỗi 503 cho đến khi set CLOUDINARY_* trong .env.',
    );
    return;
  }
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  configured = true;
  logger.info({ cloudName: env.CLOUDINARY_CLOUD_NAME }, 'Cloudinary client initialized');
}

/** Check xem có thể upload được không (dùng cho health check + middleware). */
export function isCloudinaryConfigured(): boolean {
  ensureConfigured();
  return configured;
}

export interface UploadOptions {
  /** Folder scope trong Cloudinary (vd 'avatars', 'content', 'handouts', 'quiz'). */
  scope: string;
  /** PublicId mong muốn (không bao gồm folder prefix). Nếu không truyền, Cloudinary tự sinh. */
  publicId?: string;
  /** Resource type: 'image' (mặc định), 'video', 'raw' (PDF, document). */
  resourceType?: 'image' | 'video' | 'raw' | 'auto';
  /** Transformation mặc định áp dụng khi trả URL (vd 'f_auto,q_auto'). */
  transformation?: string;
  /** Overwrite nếu publicId đã tồn tại. */
  overwrite?: boolean;
  /** Tag để nhóm asset (vd 'user-123'). */
  tags?: string[];
}

export interface UploadResult {
  publicId: string;
  url: string;
  secureUrl: string;
  width?: number;
  height?: number;
  format: string;
  bytes: number;
  resourceType: string;
  originalFilename?: string;
}

/**
 * Upload 1 buffer lên Cloudinary dùng stream API (không ghi file tạm).
 * @throws AppError(INTERNAL_ERROR) nếu credentials chưa config hoặc upload fail.
 */
export function uploadBuffer(
  buffer: Buffer,
  options: UploadOptions,
): Promise<UploadResult> {
  ensureConfigured();
  if (!configured) {
    throw new AppError(
      ERROR_CODES.INTERNAL_ERROR,
      'Cloudinary chưa được cấu hình. Set CLOUDINARY_* trong .env để bật upload.',
      { status: 503 },
    );
  }

  const folder = `${env.CLOUDINARY_UPLOAD_FOLDER}/${options.scope}`;
  return new Promise<UploadResult>((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: options.publicId,
        resource_type: options.resourceType ?? 'auto',
        overwrite: options.overwrite ?? false,
        tags: options.tags,
        // Transformation mặc định cho delivery — áp dụng khi gọi `secure_url`.
        // Mọi URL trả về sẽ có `f_auto,q_auto` ở đầu nếu không override.
        transformation: [{ fetch_format: 'auto', quality: 'auto' }],
      },
      (error: UploadApiErrorResponse | undefined, result: UploadApiResponse | undefined) => {
        if (error) {
          logger.error({ err: error, scope: options.scope }, 'Cloudinary upload failed');
          reject(
            new AppError(
              ERROR_CODES.INTERNAL_ERROR,
              `Upload lên Cloudinary thất bại: ${error.message ?? 'unknown error'}`,
              { cause: error, status: 502 },
            ),
          );
          return;
        }
        if (!result) {
          reject(new AppError(ERROR_CODES.INTERNAL_ERROR, 'Cloudinary trả về response rỗng'));
          return;
        }
        resolve({
          publicId: result.public_id,
          url: result.url,
          secureUrl: result.secure_url,
          width: result.width,
          height: result.height,
          format: result.format,
          bytes: result.bytes,
          resourceType: result.resource_type,
          originalFilename: result.original_filename,
        });
      },
    );
    uploadStream.end(buffer);
  });
}

/**
 * Xoá 1 asset trên Cloudinary theo publicId.
 * Trả `true` nếu xoá thành công hoặc asset không tồn tại (idempotent).
 */
export async function deleteAsset(publicId: string, resourceType = 'image'): Promise<boolean> {
  ensureConfigured();
  if (!configured) {
    logger.warn({ publicId }, 'Skip delete: Cloudinary chưa configured');
    return false;
  }
  try {
    const result = (await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
      invalidate: true,
    })) as { result?: string };
    logger.info({ publicId, result: result.result }, 'Cloudinary delete');
    return result.result === 'ok' || result.result === 'not found';
  } catch (error) {
    logger.error({ err: error, publicId }, 'Cloudinary delete failed');
    // Không throw — best-effort cleanup. Nếu fail, admin sẽ dọn sau.
    return false;
  }
}

/**
 * Build delivery URL với transformation tùy chỉnh.
 * Dùng cho favicon, og-image, hoặc khi cần URL ngoài context upload.
 */
export function buildDeliveryUrl(publicId: string, transforms: string[] = []): string {
  ensureConfigured();
  const base = `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload`;
  const transformSegment = transforms.length > 0 ? `/${transforms.join(',')}` : '';
  return `${base}${transformSegment}/${publicId}`;
}
