/**
 * `EscrowDisclosureService` — ghi/nhận việc user chấp nhận công bố giám sát.
 *
 * ## Vì sao cần
 *
 * Theo quyết định sản phẩm: trước lần chat mã hoá đầu-cuối ĐẦU TIÊN, user
 * phải được thông báo rõ rằng giám sát viên được phân công có thể đọc nội
 * dung cuộc trò chuyện (lớp compliance/escrow), và mọi lần truy cập đều
 * được ghi nhật ký.
 *
 * Chấp nhận được lưu trên chính user (`users.escrow_disclosure_accepted_at`)
 * → chỉ hỏi 1 lần, không hỏi lại sau đó.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { users } from '../../../database/drizzle/schema.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';

export interface EscrowDisclosureState {
  /** `true` = user đã chấp nhận → không hiện màn hình công bố nữa. */
  accepted: boolean;
  /** Thời điểm chấp nhận (ISO) — `null` nếu chưa chấp nhận. */
  acceptedAt: string | null;
}

export class EscrowDisclosureService {
  private readonly audit: DrizzleAuditService;

  constructor(private readonly db: Db) {
    this.audit = new DrizzleAuditService(db);
  }

  /** Trạng thái công bố của 1 user. */
  async getState(userId: string): Promise<EscrowDisclosureState> {
    const rows = await this.db
      .select({ acceptedAt: users.escrowDisclosureAcceptedAt })
      .top(1)
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    const row = rows[0];
    if (!row) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy người dùng');
    }
    const acceptedAt = row.acceptedAt ?? null;
    return {
      accepted: acceptedAt !== null,
      acceptedAt: acceptedAt ? new Date(acceptedAt).toISOString() : null,
    };
  }

  /**
   * Ghi nhận user chấp nhận công bố.
   *
   * Idempotent: nếu đã chấp nhận rồi thì giữ nguyên mốc thời gian cũ (không
   * ghi đè) — để audit trail phản ánh đúng lần đầu.
   */
  async accept(userId: string): Promise<EscrowDisclosureState> {
    const current = await this.getState(userId);
    if (current.accepted) return current;

    const now = new Date().toISOString();
    await this.db
      .update(users)
      .set({ escrowDisclosureAcceptedAt: now, updatedAt: now })
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));

    await this.audit.record({
      actorId: userId,
      action: 'escrow_disclosure_accepted',
      entity: 'user',
      entityId: userId,
      metadata: { acceptedAt: now },
    });

    return { accepted: true, acceptedAt: now };
  }
}
