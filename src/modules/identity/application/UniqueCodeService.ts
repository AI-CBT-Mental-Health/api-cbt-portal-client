/**
 * @file UniqueCodeService — cấp mã định danh unique cho user.
 *
 * Mã được sinh từ biệt danh + entropy ngẫu nhiên, nhưng vẫn có thể trùng với
 * mã đã tồn tại (xác suất rất nhỏ, nhưng không phải 0). Vì vậy service kiểm
 * tra DB trước khi gán và thử lại tối đa N lần.
 *
 * Cần thiết vì `users.unique_code` có UNIQUE constraint — insert trùng sẽ nổ
 * `UNIQUE KEY violation` và làm hỏng cả transaction đăng ký.
 */
import { eq } from 'drizzle-orm';

import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import { users } from '../../../database/drizzle/schema.js';
import { generateUniqueCode } from '../domain/uniqueCode.js';

/** Số lần thử tối đa khi mã sinh ra bị trùng. */
const MAX_ATTEMPTS = 5;

export class UniqueCodeService {
  constructor(private readonly db: Db) {}

  /**
   * Sinh mã định danh chưa tồn tại trong DB.
   *
   * @param nickname - biệt danh của user (base dễ đọc cho mã).
   * @param excludeUserId - bỏ qua user này khi kiểm tra trùng (dùng khi đổi
   *   biệt danh — mã cũ của chính user không tính là trùng).
   */
  async generate(nickname: string | null | undefined, excludeUserId?: string): Promise<string> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const code = generateUniqueCode(nickname);
      const existing = await this.findByCode(code, excludeUserId);
      if (!existing) return code;
    }
    // Hết lượt thử mà vẫn trùng — KHÔNG trả mã chưa kiểm tra, vì insert sẽ
    // nổ `UNIQUE KEY violation` thành lỗi 500. Ném 409 để client biết thử lại.
    throw new AppError(
      ERROR_CODES.CONFLICT,
      'Khong sinh duoc ma dinh danh duy nhat. Vui long thu lai.',
    );
  }

  /** Tìm user đang dùng mã này. */
  private async findByCode(code: string, excludeUserId?: string): Promise<string | null> {
    const rows = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(eq(users.uniqueCode, code));

    const found = rows[0];
    if (!found) return null;
    if (excludeUserId && found.id === excludeUserId) return null;
    return found.id;
  }
}
