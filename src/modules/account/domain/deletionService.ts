/**
 * @file deletionService — Right-to-delete flow (ND 13/2023 Điều 11).
 *
 * Flow:
 * 1. requestDeletion(userId, reason) → tạo DeletionRequest pending + confirm_token.
 * 2. Gửi email (qua notificationService sau, hoặc log) cho user.
 * 3. confirmDeletion(token) → status='confirmed', scheduledDeletionAt = now+7d.
 * 4. Sau 7 ngày, cron (hoặc manual) chạy completeDeletion() → anonymize PII + revoke tokens.
 *
 * PII redaction (theo ND 13/2023):
 * - email = `deleted-<id>@removed.local`
 * - fullName = 'Người dùng đã xoá'
 * - phone = NULL
 * - avatar = NULL
 * - passwordHash = random un-usable
 * - status = 'inactive'
 * - deletedAt = now (soft)
 *
 * Giữ nguyên id + role + audit logs (y tế).
 *
 * ## Pha 4 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`:
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `repo.save(entity)` (insert hoặc update) | `db.insert(...)` / `db.update(...).set(...)` |
 * | `dataSource.transaction()` | `withTx()` của `db.ts` |
 * | `em.query(sql, [params])` với `@0`, `@1` | `db.execute(sql.raw(...))` — MSSQL dùng `@0`, `@1`… |
 * | `datetime2` trả `Date` | cột `mode: 'string'` → chuỗi ISO; so sánh bằng `Date.parse()` |
 * | `@DeleteDateColumn` | `isNull(deletedAt)` tường minh ở mọi query đọc |
 *
 * ## Vì sao audit ghi bằng `DrizzleAuditService`
 *
 * Bản TypeORM dùng `AuditService` (TypeORM). Module đã migrate không được phụ
 * thuộc `DataSource` chỉ để ghi 1 dòng audit — `DrizzleAuditService` là
 * implementation Drizzle của cùng contract (`AuditRecorder`).
 */
import { randomBytes, createHash } from 'node:crypto';
import { and, desc, eq, isNull, lte } from 'drizzle-orm';

import { logger } from '../../../core/logger/logger.js';
import { type Db, withTx } from '../../../database/db.js';
import {
  auditLogs,
  deletionRequests,
  notificationPreferences,
  refreshTokens,
  users,
} from '../../../database/drizzle/schema.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';

const COOLING_OFF_DAYS = 7;

/** Row `deletion_requests` đọc từ DB (cột thời gian là chuỗi ISO). */
export type DeletionRequestRow = typeof deletionRequests.$inferSelect;

export class DeletionService {
  private readonly db: Db;
  private readonly audit: DrizzleAuditService;

  constructor(db: Db) {
    this.db = db;
    this.audit = new DrizzleAuditService(db);
  }

  /**
   * Step 1: User yêu cầu xoá tài khoản.
   * Trả về `{ requestId, confirmToken }` để gửi qua email.
   */
  async requestDeletion(
    userId: string,
    reason: string | null,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ requestId: string; confirmToken: string }> {
    // Check có request pending chưa (user spam).
    const existing = await this.findRequestByUserAndStatus(userId, 'pending');
    if (existing) {
      return { requestId: existing.id, confirmToken: existing.confirmToken };
    }

    // Check có request confirmed chưa → user muốn huỷ hoặc tiếp tục đợi
    // cooling-off.
    const confirmed = await this.findRequestByUserAndStatus(userId, 'confirmed');
    if (confirmed) {
      return { requestId: confirmed.id, confirmToken: confirmed.confirmToken };
    }

    const confirmToken = randomBytes(32).toString('hex');
    const id = `dr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    await this.db.insert(deletionRequests).values({
      id,
      userId,
      status: 'pending',
      reason: reason ?? null,
      confirmToken,
      confirmedAt: null,
      scheduledDeletionAt: null,
      completedAt: null,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
    });

    await this.audit.record({
      actorId: userId,
      action: 'deletion_requested',
      entity: 'user',
      entityId: userId,
      metadata: { requestId: id, reason: reason ?? null },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    logger.info({ userId, requestId: id }, 'Deletion requested');
    return { requestId: id, confirmToken };
  }

  /**
   * Step 2: User click confirm link (FE gọi POST /account/confirm-deletion).
   */
  async confirmDeletion(
    confirmToken: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ userId: string; scheduledDeletionAt: Date }> {
    const rows = await this.db
      .select()
      .top(1)
      .from(deletionRequests)
      .where(
        and(
          eq(deletionRequests.confirmToken, confirmToken),
          eq(deletionRequests.status, 'pending'),
          isNull(deletionRequests.deletedAt),
        ),
      );
    const req = rows[0];
    if (!req) {
      throw new Error('Confirm token is invalid or has already been used');
    }

    const now = new Date();
    const scheduledDeletionAt = new Date(
      now.getTime() + COOLING_OFF_DAYS * 24 * 60 * 60 * 1000,
    );

    await this.db
      .update(deletionRequests)
      .set({
        status: 'confirmed',
        confirmedAt: now.toISOString(),
        scheduledDeletionAt: scheduledDeletionAt.toISOString(),
        updatedAt: now.toISOString(),
      })
      .where(eq(deletionRequests.id, req.id));

    await this.audit.record({
      actorId: req.userId,
      action: 'deletion_confirmed',
      entity: 'user',
      entityId: req.userId,
      metadata: { requestId: req.id, scheduledDeletionAt: scheduledDeletionAt.toISOString() },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    logger.info({ userId: req.userId, requestId: req.id }, 'Deletion confirmed');
    return { userId: req.userId, scheduledDeletionAt };
  }

  /**
   * Huỷ yêu cầu (user đổi ý trong 7 ngày).
   */
  async cancelDeletion(
    userId: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<void> {
    const req =
      (await this.findRequestByUserAndStatus(userId, 'pending')) ??
      (await this.findRequestByUserAndStatus(userId, 'confirmed'));
    if (!req) return;

    const now = new Date().toISOString();
    await this.db
      .update(deletionRequests)
      .set({ status: 'cancelled', cancelledAt: now, updatedAt: now })
      .where(eq(deletionRequests.id, req.id));

    await this.audit.record({
      actorId: userId,
      action: 'deletion_cancelled',
      entity: 'user',
      entityId: userId,
      metadata: { requestId: req.id },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
  }

  /**
   * Lấy trạng thái hiện tại của yêu cầu xoá.
   */
  async getStatus(userId: string): Promise<{
    hasPending: boolean;
    status: 'none' | 'pending' | 'confirmed' | 'completed' | 'cancelled';
    scheduledDeletionAt: Date | null;
  }> {
    const rows = await this.db
      .select()
      .top(1)
      .from(deletionRequests)
      .where(
        and(
          eq(deletionRequests.userId, userId),
          isNull(deletionRequests.deletedAt),
        ),
      )
      .orderBy(desc(deletionRequests.createdAt));

    const req = rows[0];
    if (!req) return { hasPending: false, status: 'none', scheduledDeletionAt: null };
    return {
      hasPending: req.status === 'pending' || req.status === 'confirmed',
      status: req.status as 'pending' | 'confirmed' | 'completed' | 'cancelled',
      scheduledDeletionAt: req.scheduledDeletionAt ? new Date(req.scheduledDeletionAt) : null,
    };
  }

  /**
   * Step 3: Cron gọi hàm này cho user đã confirm và đến hạn.
   * Anonymize PII, revoke tokens, purge web-push.
   * Ghi audit `account_deletion_completed`.
   */
  async completeDeletion(
    userId: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<void> {
    const userRows = await this.db
      .select()
      .top(1)
      .from(users)
      .where(eq(users.id, userId));
    const user = userRows[0];
    if (!user) return;

    const hashedId = createHash('sha256').update(user.id).digest('hex').slice(0, 12);
    const now = new Date().toISOString();

    await withTx(async (tx) => {
      // 1. Anonymize PII.
      await tx
        .update(users)
        .set({
          email: `deleted-${hashedId}@removed.local`,
          fullName: 'Người dùng đã xoá',
          phone: null,
          avatar: null,
          passwordHash: `!REDACTED-${randomBytes(16).toString('hex')}`,
          status: 'inactive',
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, userId));

      // 2. Purge web-push subscription + disable push.
      await tx
        .update(notificationPreferences)
        .set({ webPushSubscription: null, webPushEnabled: false, updatedAt: now })
        .where(
          and(
            eq(notificationPreferences.userId, userId),
            isNull(notificationPreferences.deletedAt),
          ),
        );

      // 3. Revoke all refresh tokens (bulk update).
      await tx
        .update(refreshTokens)
        .set({ revokedAt: now, updatedAt: now })
        .where(
          and(
            eq(refreshTokens.userId, userId),
            isNull(refreshTokens.revokedAt),
            isNull(refreshTokens.deletedAt),
          ),
        );

      // 4. Mark DeletionRequest completed.
      const reqRows = await tx
        .select()
        .top(1)
        .from(deletionRequests)
        .where(
          and(
            eq(deletionRequests.userId, userId),
            eq(deletionRequests.status, 'confirmed'),
            isNull(deletionRequests.deletedAt),
          ),
        )
        .orderBy(desc(deletionRequests.createdAt));

      const req = reqRows[0];
      if (req) {
        await tx
          .update(deletionRequests)
          .set({ status: 'completed', completedAt: now, updatedAt: now })
          .where(eq(deletionRequests.id, req.id));
      }

      // 5. Audit (audit_log KHÔNG bị archive, vẫn giữ lại theo 10-năm policy).
      await tx.insert(auditLogs).values({
        id: `au-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        actorId: userId,
        action: 'account_deletion_completed',
        entity: 'user',
        entityId: userId,
        metadata: JSON.stringify({ anonymizedAt: now }),
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
        createdAt: now,
        updatedAt: now,
      });
    });

    logger.info({ userId }, 'Account deletion completed (PII anonymized)');
  }

  /**
   * Cron helper: tìm các request confirmed và đến hạn.
   */
  async findDueForCompletion(now: Date = new Date()): Promise<DeletionRequestRow[]> {
    return this.db
      .select()
      .from(deletionRequests)
      .where(
        and(
          eq(deletionRequests.status, 'confirmed'),
          lte(deletionRequests.scheduledDeletionAt, now.toISOString()),
          isNull(deletionRequests.deletedAt),
        ),
      );
  }

  /* -------------------------------------------------------------- helpers */

  /** Request gần nhất của user với 1 trạng thái cụ thể. */
  private async findRequestByUserAndStatus(
    userId: string,
    status: 'pending' | 'confirmed',
  ): Promise<DeletionRequestRow | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(deletionRequests)
      .where(
        and(
          eq(deletionRequests.userId, userId),
          eq(deletionRequests.status, status),
          isNull(deletionRequests.deletedAt),
        ),
      );
    return rows[0];
  }
}