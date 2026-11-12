/**
 * @file displayIdentity — cách hiển thị MỘT người cho người khác.
 *
 * ## Chính sách
 *
 * Khi bên đối diện cần gọi tên bạn (therapist gọi tên client, client gọi tên
 * therapist), ta hiện **duy nhất**:
 *
 * ```
 * Biệt danh (@mã định danh)
 * ```
 *
 * Ví dụ: `Bông (@bong-7x3k)`.
 *
 * - **Biệt danh** — thân thiện, do chính người dùng chọn.
 * - **Mã định danh** — unique toàn hệ thống, phân biệt được hai người trùng
 *   biệt danh. Không chứa PII nên an toàn để hiển thị.
 *
 * Tên pháp lý (`full_name`) **không bao giờ** nằm trong chuỗi này — kể cả khi
 * đã mask (`Họ + ***`) thì vẫn không giúp phân biệt hai người trùng họ.
 *
 * ## Quan hệ với `core/format/identityMask.ts`
 *
 * `identityMask.ts` lo **ẩn** thông tin (email, địa chỉ, tên thật).
 * File này lo **gọi tên** — hai chiều độc lập: người dùng vẫn có thể thấy
 * email của đồng nghiệp (therapist xem đồng nghiệp) trong khi tên hiển thị
 * vẫn là `Biệt danh (@mã)`.
 */

/** Chuỗi tên hiển thị khi không có biệt danh (dữ liệu cũ). */
const FALLBACK_LABEL = 'Người dùng';

/**
 * Dựng chuỗi tên hiển thị cho một user.
 *
 * @param nickname - biệt danh (`users.nickname`).
 * @param uniqueCode - mã định danh (`users.unique_code`), kèm dấu `@`.
 * @returns `Biệt danh (@mã)`, hoặc chỉ mã nếu thiếu biệt danh.
 */
export function formatDisplayIdentity(
  nickname: string | null | undefined,
  uniqueCode: string | null | undefined,
): string {
  const label = nickname?.trim() || FALLBACK_LABEL;
  const code = uniqueCode?.trim();
  return code ? `${label} (${code})` : label;
}

/**
 * Dựng chuỗi tên hiển thị từ một row user.
 *
 * @param user - object có `nickname` và `uniqueCode` (shape từ Drizzle).
 */
export function displayIdentityOf(user: {
  nickname?: string | null;
  uniqueCode?: string | null;
}): string {
  return formatDisplayIdentity(user.nickname, user.uniqueCode);
}
