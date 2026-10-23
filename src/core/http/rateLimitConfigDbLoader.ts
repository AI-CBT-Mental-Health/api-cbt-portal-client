/**
 * DB loader cho `rateLimitConfig.refreshRateLimitConfig`.
 *
 * Lấy 1 row từ bảng `rate_limit_settings`, map sang `RateLimitHotState`.
 *
 * Tach rieng de:
 * - Unit test không cần DB thật (mock loader).
 * - Worker auto re-enable có thể gọi trực tiếp không qua cache layer.
 *
 * ## Pha 2 — đã migrate sang Drizzle
 *
 * Trước đây nhận `DataSource` (TypeORM) và dùng `dataSource.query()` với
 * placeholder `@0` (cú pháp riêng của TypeORM — driver `mssql` thuần **không**
 * hiểu placeholder này).
 *
 * Nay nhận `Db` (client Drizzle) và dùng query builder type-safe.
 *
 * ### Quy ước thời gian
 *
 * Cột `expires_at` khai báo `mode: 'string'` → giá trị là **chuỗi ISO**.
 * `RateLimitHotState.expiresAt` lại là **epoch ms** (number) — nên ta
 * chuyển đổi tại biên.
 */
import { and, eq, isNull } from 'drizzle-orm';

import { type Db } from '../../database/db.js';
import { rateLimitSettings } from '../../database/drizzle/schema.js';
import {
  RATE_LIMIT_KEYS,
  type RateLimitKey,
} from '../../database/rateLimitKeys.js';
import type { RateLimitHotState } from './rateLimitConfig.js';

/** Đọc 1 row từ DB, trả null nếu không tồn tại. */
export async function loadKeyFromDb(
  db: Db,
  key: RateLimitKey,
): Promise<RateLimitHotState | null> {
  const rows = await db
    .select({
      isDisabled: rateLimitSettings.isDisabled,
      expiresAt: rateLimitSettings.expiresAt,
    })
    .top(1)
    .from(rateLimitSettings)
    .where(
      and(
        eq(rateLimitSettings.settingKey, key),
        isNull(rateLimitSettings.deletedAt),
      ),
    );
  if (rows.length === 0) return null;
  const row = rows[0];
  if (!row) return null;
  return rowToState(row);
}

/** Đọc tất cả 3 key trong 1 query (parallel-friendly qua Promise.all). */
export async function loadAllFromDb(
  db: Db,
): Promise<Array<{ key: RateLimitKey; state: RateLimitHotState | null }>> {
  return Promise.all(
    RATE_LIMIT_KEYS.map(async (key) => ({
      key,
      state: await loadKeyFromDb(db, key),
    })),
  );
}

function rowToState(row: {
  isDisabled: boolean;
  expiresAt: string | null;
}): RateLimitHotState {
  return {
    isDisabled: Boolean(row.isDisabled),
    // `expires_at` là chuỗi ISO (`mode: 'string'`) → chuyển sang epoch ms.
    expiresAt: row.expiresAt ? new Date(row.expiresAt).getTime() : null,
  };
}

/**
 * Functional loader (Closure capture `Db`) dùng cho
 * `rateLimitConfig.refreshRateLimitConfig({ loadFromDb })`.
 */
export function makeDbLoader(
  db: Db,
): (key: RateLimitKey) => Promise<RateLimitHotState | null> {
  return (key) => loadKeyFromDb(db, key);
}

/**
 * Default loader — phải setup sau khi `Db` sẵn sàng. Route handler
 * module-level config goi `setDefaultDb()` luc startup.
 */
let _db: Db | null = null;
export function setDefaultDb(db: Db): void {
  _db = db;
}

/**
 * Lazy functional loader sử dụng default `Db`. Trả về state enabled
 * nếu `Db` chưa sẵn sàng (fail-open — an toàn hơn fail-closed).
 */
export async function loadFromDb(
  key: RateLimitKey,
): Promise<RateLimitHotState | null> {
  if (!_db) {
    return { isDisabled: false, expiresAt: null };
  }
  return loadKeyFromDb(_db, key);
}
