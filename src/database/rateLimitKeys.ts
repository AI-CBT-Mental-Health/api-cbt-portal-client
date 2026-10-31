/**
 * Key của rate-limit runtime config — tách riêng khỏi entity TypeORM.
 *
 * ## Vì sao tách ra
 *
 * `RATE_LIMIT_KEYS` trước đây nằm trong
 * `src/database/entities/RateLimitSetting.ts` (file TypeORM). Module đã
 * migrate sang Drizzle (Pha 2) vẫn cần 3 key này, nhưng **không được**
 * import từ file entity — nếu không module Drizzle lại kéo theo
 * `typeorm`/`reflect-metadata` và mất đúng mục tiêu của việc migrate.
 *
 * Vì vậy key nằm ở đây (tầng `database`, không phụ thuộc ORM nào), và:
 * - `core/http/rateLimit*.ts` import từ đây.
 * - `database/entities/RateLimitSetting.ts` (legacy, xoá ở Pha 5) import
 *   từ đây để không còn 2 nguồn sự thật.
 *
 * Pha 5 sẽ xoá thư mục `entities/` — file này được giữ lại.
 */

/**
 * Limiter admin có thể bật/tắt. Tất cả mặc định TẮT (opt-in).
 * - `general`/`auth`/`clinical`: Express middleware ở `core/http/rateLimit.ts`.
 * - `chat`: token bucket socket.io ở `modules/chat/infrastructure/chatRateLimit.ts`.
 */
export const RATE_LIMIT_KEYS = ['general', 'auth', 'clinical', 'chat'] as const;

/** Union type của các key — dùng cho type-safe ở mọi nơi. */
export type RateLimitKey = (typeof RATE_LIMIT_KEYS)[number];

/**
 * Type guard cho `RateLimitKey`.
 *
 * ## Vì sao cần
 *
 * Cột `rate_limit_settings.setting_key` là `nvarchar(50)` — DB **không** có
 * CHECK constraint ràng buộc giá trị (đã verify bằng `sys.check_constraints`).
 * Nên khi đọc bằng Drizzle, kiểu là `string` chứ không phải union type.
 *
 * Ta dùng guard này để ép về `RateLimitKey` khi đọc — đồng thời phát hiện
 * được row lạ (do admin nhập tay / script cũ) thay vì lặng lẽ xử lý sai.
 */
export function isRateLimitKey(value: string): value is RateLimitKey {
  return (RATE_LIMIT_KEYS as readonly string[]).includes(value);
}
