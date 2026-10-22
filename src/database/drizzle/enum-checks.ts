/**
 * Enum-check constraint — lớp Drizzle đọc từ registry dùng chung.
 *
 * ## Vì sao có file riêng
 *
 * `drizzle-kit pull` KHÔNG đọc được `CHECK CONSTRAINT` của MSSQL, và
 * `drizzle-kit generate` cũng không sinh lại được từ schema TypeScript. Nên
 * ta giữ danh mục constraint ở `src/database/enum-registry.ts` — nơi duy
 * nhất, dùng chung cho:
 *   - `tests/unit/enum-constraints.test.ts` (đối chiếu với entity)
 *   - migration `1792510000000-RestoreEnumCheckConstraints` (apply vào DB)
 *   - tầng Drizzle (file này)
 *
 * File này chỉ re-export + cung cấp helper cho code Drizzle, không khai báo
 * giá trị enum ở đây — tránh tình trạng hai nơi cùng nói một đằng khác
 * nhau (đó chính là lý do các CHECK constraint bị rơi mất ở lần viết lại
 * migration trước).
 *
 * Lưu ý cú pháp MSSQL khác Postgres:
 *   ALTER TABLE [users] WITH NOCHECK
 *     ADD CONSTRAINT [CK_users_role] CHECK ([role] IN ('client','therapist',...))
 *
 * Dùng `WITH NOCHECK` để KHÔNG validate lại row hiện có (dữ liệu cũ có
 * thể lệch). Ràng buộc vẫn có hiệu lực cho mọi `INSERT`/`UPDATE` sau đó.
 */
import {
  ENUM_CHECKS,
  RANGE_CHECKS,
  allCheckSql,
  checksByTable,
  enumCheckSql,
  findEnumCheck,
  rangeCheckSql,
  TOTAL_CHECKS,
  type EnumCheck,
  type RangeCheck,
} from '../enum-registry.js';

export {
  ENUM_CHECKS,
  RANGE_CHECKS,
  allCheckSql,
  checksByTable,
  enumCheckSql,
  findEnumCheck,
  rangeCheckSql,
  TOTAL_CHECKS,
};
export type { EnumCheck, RangeCheck };

/** Roles accepted by `users.role`. */
export const CK_USERS_ROLE_VALUES = [
  'client',
  'therapist',
  'supervisor',
  'admin',
] as const;

/** Statuses accepted by `users.status`. */
export const CK_USERS_STATUS_VALUES = ['active', 'inactive', 'locked'] as const;

/** Severity cho `phq9_assessments.severity`. */
export const CK_PHQ9_SEVERITY_VALUES = [
  'minimal',
  'mild',
  'moderate',
  'moderately-severe',
  'severe',
  // Frontend mock còn dùng `moderate_severe` (snake_case); chuẩn hoá sang
  // hyphen trước khi INSERT.
] as const;

/** Severity cho `alerts.severity`. */
export const CK_ALERTS_SEVERITY_VALUES = ['low', 'medium', 'high'] as const;

/** Status cho `alerts.status`. */
export const CK_ALERTS_STATUS_VALUES = [
  'pending',
  'acknowledged',
  'resolved',
  'dismissed',
] as const;

/**
 * Snapshot các constraint dùng ở Pha 1+.
 *
 * Giữ alias cũ để không phá vỡ import đang tồn tại; nội dung lấy từ
 * registry chung nên không thể lệch.
 */
export const ENUM_CHECKS_FOR_PHASE_1 = ENUM_CHECKS;
