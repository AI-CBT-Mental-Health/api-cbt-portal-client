/**
 * Rate-limit runtime config — cho phép admin tạm thời disable rate-limit
 * qua UI (khi deploy, debug, hoặc traffic spike).
 *
 * Mỗi row tương ứng một limiter: `general` (toàn API), `auth`
 * (chống brute-force `/auth/*`), `clinical` (ghi dữ liệu lâm sàng).
 *
 * Storage là 1 row per key thay vì 3 cột boolean — tiện audit trail
 * (`disabled_by`, `disabled_reason`), auto re-enable (`expires_at`), và
 * mở rường tương lai nếu thêm limiter thứ 4.
 */
import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/** 3 limiter hiện đang dùng ở `core/http/rateLimit.ts`. */
export const RATE_LIMIT_KEYS = ['general', 'auth', 'clinical'] as const;
export type RateLimitKey = (typeof RATE_LIMIT_KEYS)[number];

@Entity('rate_limit_settings')
@Index(['settingKey'], { unique: true })
export class RateLimitSetting extends AppBaseEntity {
  /** Tên limiter do TypeORM sinh snake_case column `setting_key`. */
  @Column({ name: 'setting_key', type: 'nvarchar', length: 50, unique: true })
  settingKey!: RateLimitKey;

  @Column({ name: 'is_disabled', type: 'bit', default: false })
  isDisabled!: boolean;

  /** Bắt buộc nhập khi tắt — đảm bảo có audit trail. */
  @Column({ name: 'disabled_reason', type: 'nvarchar', length: 500, nullable: true })
  disabledReason!: string | null;

  /** ID admin thực hiện toggle (tham chiếu `users.id`). */
  @Column({ name: 'disabled_by', type: 'nvarchar', length: 64, nullable: true })
  disabledBy!: string | null;

  /** NULL = phải bật lại thủ công; có giá trị = auto re-enable. */
  @Column({ name: 'expires_at', type: 'datetime2', precision: 0, nullable: true })
  expiresAt!: Date | null;
}
