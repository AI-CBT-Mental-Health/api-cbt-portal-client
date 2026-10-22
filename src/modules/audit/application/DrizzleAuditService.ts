/**
 * `DrizzleAuditService` — ghi audit log bằng Drizzle (Pha 2+).
 *
 * ## Vai trò
 *
 * Module đã migrate sang Drizzle không được phụ thuộc `DataSource` (TypeORM)
 * chỉ để ghi 1 dòng audit log. `DrizzleAuditService` là implementation
 * Drizzle của contract `AuditRecorder`.
 *
 * ## Đặc điểm
 *
 * - Cột `metadata` là `ntext` (JSON string) → serialize/parse thủ công.
 *   TypeORM dùng `simple-json` nên tự serialize; Drizzle không có codec JSON
 *   cho MSSQL nên ta tự làm.
 * - Cột `created_at`/`updated_at` có default `getdate()` trong DB, nhưng ta
 *   ghi tường minh bằng `toISOString()` để:
 *   (a) khớp với hành vi TypeORM (`@CreateDateColumn` ghi UTC digits), và
 *   (b) không phụ thuộc timezone của server DB.
 *
 *   Đã verify: container MSSQL chạy UTC → `getdate()` và `toISOString()`
 *   cho cùng giá trị. Ghi tường minh vẫn an toàn hơn khi deploy ở máy
 *   đặt timezone khác.
 */
import { type Db } from '../../../database/db.js';
import { auditLogs } from '../../../database/drizzle/schema.js';
import type { AuditInput, AuditRecorder } from './AuditRecorder.js';

export class DrizzleAuditService implements AuditRecorder {
  constructor(private readonly db: Db) {}

  async record(input: AuditInput): Promise<void> {
    const now = new Date().toISOString();
    await this.db.insert(auditLogs).values({
      id: newAuditId(),
      actorId: input.actorId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      // `metadata` là `ntext` → lưu JSON string. `undefined` (không truyền)
      // = NULL, còn `null` cũng = NULL — dùng `?? null` cho rõ ràng.
      metadata: input.metadata ? JSON.stringify(input.metadata) : null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }
}

/** ID cho row audit mới — giữ prefix `au-` cho đồng nhất với seed hiện có. */
function newAuditId(): string {
  return `au-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
