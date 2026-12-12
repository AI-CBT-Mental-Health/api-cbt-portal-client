/**
 * Upload service — business logic cho việc upload file lên Cloudinary.
 *
 * Tách riêng khỏi routes để:
 * - Validate mime/size tập trung (BE quyết định policy, FE chỉ hiển thị hint)
 * - Sinh publicId nhất quán
 * - Dễ test (mock uploadBuffer mà không cần setup Express)
 */
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import {
  uploadBuffer,
  deleteAsset,
  type UploadOptions,
  type UploadResult,
} from '../infrastructure/cloudinaryClient.js';

/** Scope hợp lệ. Mỗi scope map với 1 folder con trong Cloudinary. */
export const UPLOAD_SCOPES = [
  'avatars',
  'content',
  'handouts',
  'quiz',
  'profile',
  'misc',
] as const;
export type UploadScope = (typeof UPLOAD_SCOPES)[number];

/** Mime type được phép upload. Tách theo resource_type để Cloudinary xử lý đúng. */
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_FILE_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', // .pptx
  'application/msword', // .doc
  'application/vnd.ms-excel', // .xls
  'application/vnd.ms-powerpoint', // .ppt
  'text/plain',
  'text/markdown',
]);

/** Size limit: ảnh 10MB, file (PDF/video) 50MB. */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

interface MulterFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/**
 * Validate và chuẩn hoá scope từ client.
 * Mặc định 'misc' nếu không truyền — không cho client chọn folder tự do.
 */
function resolveScope(raw: unknown): UploadScope {
  if (typeof raw === 'string' && (UPLOAD_SCOPES as readonly string[]).includes(raw)) {
    return raw as UploadScope;
  }
  return 'misc';
}

/**
 * Sinh publicId từ originalname + timestamp + random.
 * Format: `<timestamp>-<rand>-<slug>` (vd `1739293-abc1-ts-ha`).
 * Scope KHÔNG đính kèm — `cloudinaryClient` tự build `folder` riêng.
 * Đảm bảo unique và dễ debug.
 */
function generatePublicId(scope: UploadScope, originalname: string): string {
  // `scope` được truyền vào để tương thích ngược, nhưng KHÔNG dùng trong output
  // nữa — Cloudinary sẽ tự ghép `folder/scope` + `public_id` khi lưu.
  void scope;
  const timestamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  const slug = originalname
    .toLowerCase()
    .replace(/\.[^.]+$/, '') // bỏ extension
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
  return `${timestamp}-${rand}-${slug || 'file'}`;
}

/** Xác định resource_type từ mime. */
function resolveResourceType(mime: string): 'image' | 'video' | 'raw' {
  if (ALLOWED_IMAGE_MIMES.has(mime)) return 'image';
  if (ALLOWED_VIDEO_MIMES.has(mime)) return 'video';
  return 'raw';
}

export interface UploadInput {
  file: MulterFile;
  scope?: unknown;
  /** PublicId mong muốn (vd để overwrite avatar user cũ). Optional. */
  publicId?: unknown;
  /** Tag tùy chỉnh, vd 'user-123'. */
  tags?: string[];
}

/**
 * Validate + upload 1 file lên Cloudinary.
 * @throws AppError(VALIDATION_ERROR | PAYLOAD_TOO_LARGE | INTERNAL_ERROR)
 */
export async function uploadOne(input: UploadInput): Promise<UploadResult> {
  const { file } = input;
  const scope = resolveScope(input.scope);
  // CHÚ Ý — `publicId` trong UploadOptions chỉ là phần "tên file", KHÔNG
  // bao gồm scope. `cloudinaryClient.uploadStream` đã tự build
  // `folder = ${CLOUDINARY_UPLOAD_FOLDER}/${scope}` rồi; nếu thêm scope
  // vào public_id thì Cloudinary sẽ gộp thành double-folder path →
  // signature mismatch. Xem git log bug 2026-10-19.
  const userPublicId =
    typeof input.publicId === 'string' && input.publicId.length > 0
      ? input.publicId
      : null;
  const publicId = userPublicId ?? generatePublicId(scope, file.originalname);

  // 1. Validate mime
  const isAllowed =
    ALLOWED_IMAGE_MIMES.has(file.mimetype) ||
    ALLOWED_VIDEO_MIMES.has(file.mimetype) ||
    ALLOWED_FILE_MIMES.has(file.mimetype);
  if (!isAllowed) {
    throw AppError.validation(
      { field: 'file', mime: file.mimetype },
      `Định dạng tệp không được hỗ trợ: ${file.mimetype}`,
    );
  }

  // 2. Validate size
  const maxBytes = ALLOWED_IMAGE_MIMES.has(file.mimetype) ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
  if (file.size > maxBytes) {
    throw new AppError(
      ERROR_CODES.PAYLOAD_TOO_LARGE,
      `Tệp "${file.originalname}" vượt quá ${Math.round(maxBytes / 1024 / 1024)}MB.`,
    );
  }

  // 3. Upload
  const options: UploadOptions = {
    scope,
    publicId,
    resourceType: resolveResourceType(file.mimetype),
    overwrite: false,
    tags: Array.isArray(input.tags) ? input.tags.filter((t): t is string => typeof t === 'string') : undefined,
  };

  return uploadBuffer(file.buffer, options);
}

/** Xoá asset (best-effort). */
export async function removeOne(publicId: string): Promise<boolean> {
  if (typeof publicId !== 'string' || publicId.length === 0) {
    throw AppError.validation({ field: 'publicId' }, 'publicId là bắt buộc');
  }
  return deleteAsset(publicId);
}
