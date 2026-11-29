/**
 * @file chatPreview — tạo preview tin nhắn cuối cho danh sách thread.
 *
 * ## VÌ SAO TÁCH RA
 *
 * Hàm thuần (không đụng DB) → unit-test được không cần MSSQL, đúng rule
 * `common-testing.mdc`.
 *
 * ## QUY TẮC
 *
 * - Tin nhắn mã hoá (E2E, server không có plaintext) → `'Tin nhắn mã hoá'`.
 * - Không có body → `null` (FE hiện "Chưa có tin nhắn").
 * - Body dài hơn 80 ký tự → cắt còn 80 ký tự + `' […]'`.
 */

/** Độ dài tối đa của preview (chưa tính hậu tố `' […]'`). */
export const LAST_MESSAGE_PREVIEW_MAX_LENGTH = 80;

/** Hậu tố gắn khi preview bị cắt bớt. */
export const LAST_MESSAGE_PREVIEW_TRUNCATED_SUFFIX = ' […]';

/** Nhãn cho tin nhắn mã hoá (server không lưu plaintext). */
export const ENCRYPTED_PREVIEW_LABEL = 'Tin nhắn mã hoá';

/**
 * Tạo preview từ 1 message.
 *
 * @param params
 * @param {string|null} [params.body] — plaintext (null với tin E2E)
 * @param {unknown} [params.ciphertext] — buffer ciphertext (nếu có)
 * @returns {string|null}
 */
export function buildLastMessagePreview({
  body,
  ciphertext,
}: {
  body?: string | null;
  ciphertext?: unknown;
} = {}): string | null {
  // Tin nhắn E2E: server không có plaintext → không lộ gì cả.
  if (ciphertext != null) return ENCRYPTED_PREVIEW_LABEL;

  if (typeof body !== 'string') return null;
  const trimmed = body.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith('{')) {
    try {
      const payload = JSON.parse(trimmed) as { type?: string; version?: number };
      if (payload.type === 'voice' && payload.version === 1) return 'Tin nhắn thoại';
    } catch {
      // Ordinary text may start with a brace.
    }
  }

  if (trimmed.length > LAST_MESSAGE_PREVIEW_MAX_LENGTH) {
    return (
      trimmed.slice(0, LAST_MESSAGE_PREVIEW_MAX_LENGTH) + LAST_MESSAGE_PREVIEW_TRUNCATED_SUFFIX
    );
  }
  return trimmed;
}
