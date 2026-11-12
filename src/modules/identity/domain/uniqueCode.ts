/**
 * @file uniqueCode — sinh mã định danh toàn cục cho user (kiểu handle TikTok).
 *
 * ## Vấn đề
 *
 * Biệt danh (`users.nickname`) là tên hiển thị thân thiện nhưng **KHÔNG
 * unique** — hai người hoàn toàn có thể cùng chọn "Bông". Khi bác sĩ nhìn
 * danh sách client, "Bông" và "Bông" là không phân biệt được.
 *
 * ## Giải pháp
 *
 * Mỗi user có một `users.unique_code` — chuỗi ngắn, unique TOÀN HỆ THỐNG
 * (mọi vai trò dùng chung một không gian, không tách client/therapist), không
 * chứa PII. Hiển thị dạng `@bong-7x3k`.
 *
 * Mã KHÔNG chứa PII nên an toàn để hiển thị cho bên đối diện — khác với
 * `anonCode` (mã ẩn danh của client, chỉ dành riêng cho therapist và chỉ
 * mang ý nghĩa trong hồ sơ lâm sàng).
 */

/** Ký tự dùng để sinh mã — bỏ ký tự dễ nhầm (0/o, 1/l/i). */
const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

/** Độ dài mã. 8 ký tự × alphabet 31 ≈ 8.5e11 khả năng — đủ dùng nhiều năm. */
const CODE_LENGTH = 8;

/**
 * Chuẩn hoá biệt danh thành slug dùng làm base của mã.
 *
 * "Bông" → "bong", "Cô Linh" → "co-linh", "Hà Vy!" → "ha-vy".
 * Chuỗi rỗng sau khi chuẩn hoá → trả `null` (dùng base sinh ngẫu nhiên).
 */
export function slugifyNickname(nickname: string | null | undefined): string | null {
  if (!nickname) return null;
  const slug = nickname
    .normalize('NFD')
    // Bỏ dấu thanh/dấu phụ: "Bông" → "Bong", "Hà" → "Ha".
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 16) : null;
}

/**
 * Sinh mã định danh từ biệt danh + entropy ngẫu nhiên.
 *
 * @param nickname - biệt danh của user (dùng làm base dễ đọc).
 * @param random - nguồn ngẫu nhiên, injectable để test deterministic.
 * @returns mã đầy đủ kèm dấu `@`, ví dụ `@bong-7x3k`.
 */
export function generateUniqueCode(
  nickname: string | null | undefined,
  random: () => number = Math.random,
): string {
  const slug = slugifyNickname(nickname);
  let suffix = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    suffix += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)]!;
  }
  return slug ? `@${slug}-${suffix}` : `@${suffix}`;
}

/**
 * Mã định danh khi user KHÔNG có biệt danh (dữ liệu cũ trước khi biệt danh
 * thành bắt buộc). Chỉ dùng cho backfill — không dùng ở luồng đăng ký.
 */
export function generateFallbackUniqueCode(random: () => number = Math.random): string {
  let suffix = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    suffix += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)]!;
  }
  return `@${suffix}`;
}
