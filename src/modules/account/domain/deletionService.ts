/**
 * @file deletionService — Right-to-delete flow (ND 13/2023 Điều 11).
 *
 * Flow:
 * 1. requestDeletion(userId, reason) → tao DeletionRequest pending + confirm_token.
 * 2. Gui email (qua notificationService sau, hoặc log) cho user.
 * 3. confirmDeletion(token) → status='confirmed', scheduledDeletionAt = now+7d.
 * 4. Sau 7 ngay, cron (hoặc manual) chay completeDeletion() → anonymize PII + revoke tokens.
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
 */

import { randomBytes, createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { logger } from '../../../core/logger/logger.js';
import { User, DeletionRequest, NotificationPreference } from '../../../database/entities/index.js';
import { AuditService } from '../../audit/application/AuditService.js';

const COOLING_OFF_DAYS = 7;

export class DeletionService {
  private readonly dataSource: DataSource;
  private readonly audit: AuditService;

  constructor(dataSource: DataSource) {
    this.dataSource = dataSource;
    this.audit = new AuditService(dataSource);
  }

  private get userRepo() {
    return this.dataSource.getRepository(User);
  }

  private get reqRepo() {
    return this.dataSource.getRepository(DeletionRequest);
  }

  private get prefRepo() {
    return this.dataSource.getRepository(NotificationPreference);
  }

  /**
   * Step 1: User yeu cau xoa tai khoan.
   * Tra ve { requestId, confirmToken } de gui qua email.
   */
  async requestDeletion(
    userId: string,
    reason: string | null,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ requestId: string; confirmToken: string }> {
    // Check co request pending chua (user spam)
    const existing = await this.reqRepo.findOne({
      where: { userId, status: 'pending' },
    });
    if (existing) {
      return { requestId: existing.id, confirmToken: existing.confirmToken };
    }

    // Check co request confirmed chua → user muon huy hoac tiep tuc doi den cooling-off
    const confirmed = await this.reqRepo.findOne({
      where: { userId, status: 'confirmed' },
    });
    if (confirmed) {
      return { requestId: confirmed.id, confirmToken: confirmed.confirmToken };
    }

    const confirmToken = randomBytes(32).toString('hex');
    const id = `dr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const req = this.reqRepo.create({
      id,
      userId,
      status: 'pending',
      reason: reason ?? null,
      confirmToken,
      confirmedAt: null,
      scheduledDeletionAt: null,
      completedAt: null,
      cancelledAt: null,
    });
    await this.reqRepo.save(req);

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
   * Step 2: User click confirm link (FE goi POST /account/confirm-deletion).
   */
  async confirmDeletion(
    confirmToken: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ userId: string; scheduledDeletionAt: Date }> {
    const req = await this.reqRepo.findOne({ where: { confirmToken, status: 'pending' } });
    if (!req) {
      throw new Error('Confirm token is invalid or has already been used');
    }

    req.status = 'confirmed';
    req.confirmedAt = new Date();
    req.scheduledDeletionAt = new Date(Date.now() + COOLING_OFF_DAYS * 24 * 60 * 60 * 1000);
    await this.reqRepo.save(req);

    await this.audit.record({
      actorId: req.userId,
      action: 'deletion_confirmed',
      entity: 'user',
      entityId: req.userId,
      metadata: { requestId: req.id, scheduledDeletionAt: req.scheduledDeletionAt.toISOString() },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    logger.info({ userId: req.userId, requestId: req.id }, 'Deletion confirmed');
    return { userId: req.userId, scheduledDeletionAt: req.scheduledDeletionAt };
  }

  /**
   * Huy yeu cau (user doi y trong 7 ngay).
   */
  async cancelDeletion(userId: string, context: { ipAddress?: string | null; userAgent?: string | null }): Promise<void> {
    const req = await this.reqRepo.findOne({
      where: [
        { userId, status: 'pending' },
        { userId, status: 'confirmed' },
      ],
    });
    if (!req) return;

    req.status = 'cancelled';
    req.cancelledAt = new Date();
    await this.reqRepo.save(req);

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
   * Lay trang thai hien tai cua yeu cau xoa.
   */
  async getStatus(userId: string): Promise<{
    hasPending: boolean;
    status: 'none' | 'pending' | 'confirmed' | 'completed' | 'cancelled';
    scheduledDeletionAt: Date | null;
  }> {
    const req = await this.reqRepo.findOne({
      where: [
        { userId, status: 'pending' },
        { userId, status: 'confirmed' },
        { userId, status: 'completed' },
        { userId, status: 'cancelled' },
      ],
      order: { createdAt: 'DESC' },
    });
    if (!req) return { hasPending: false, status: 'none', scheduledDeletionAt: null };
    return {
      hasPending: req.status === 'pending' || req.status === 'confirmed',
      status: req.status,
      scheduledDeletionAt: req.scheduledDeletionAt,
    };
  }

  /**
   * Step 3: Cron goi ham nay cho user da confirm va den han.
   * Anonymize PII, revoke tokens, purge web-push.
   * Ghi audit `account_deletion_completed`.
   */
  async completeDeletion(
    userId: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<void> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) return;

    const hashedId = createHash('sha256').update(user.id).digest('hex').slice(0, 12);

    return this.dataSource.transaction(async (em) => {
      const userRepo = em.getRepository(User);
      const prefRepo = em.getRepository(NotificationPreference);

      // 1. Anonymize PII
      user.email = `deleted-${hashedId}@removed.local`;
      user.fullName = 'Người dùng đã xoá';
      user.phone = null;
      user.avatar = null;
      user.passwordHash = `!REDACTED-${randomBytes(16).toString('hex')}`;
      user.status = 'inactive';
      user.deletedAt = new Date();
      await userRepo.save(user);

      // 2. Purge web-push subscription + disable push
      const pref = await prefRepo.findOne({ where: { userId } });
      if (pref) {
        pref.webPushSubscription = null;
        pref.webPushEnabled = false;
        await prefRepo.save(pref);
      }

      // 3. Revoke all refresh tokens (bulk update)
      await em.query(
        'UPDATE refresh_tokens SET revoked_at = SYSUTCDATETIME() WHERE user_id = @0 AND revoked_at IS NULL',
        [userId],
      );

      // 4. Mark DeletionRequest completed
      const req = await em.getRepository(DeletionRequest).findOne({
        where: { userId, status: 'confirmed' },
        order: { createdAt: 'DESC' },
      });
      if (req) {
        req.status = 'completed';
        req.completedAt = new Date();
        await em.getRepository(DeletionRequest).save(req);
      }

      // 5. Audit (audit_log KHONG bi archive, van giu lai theo 10-nam policy)
      await em.query(
        `INSERT INTO audit_logs (id, actor_id, action, entity, entity_id, metadata, ip_address, user_agent, created_at, updated_at)
         VALUES (@0, @1, @2, @3, @4, @5, @6, @7, SYSUTCDATETIME(), SYSUTCDATETIME())`,
        [
          `au-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId,
          'account_deletion_completed',
          'user',
          userId,
          JSON.stringify({ anonymizedAt: new Date().toISOString() }),
          context.ipAddress ?? null,
          context.userAgent ?? null,
        ],
      );
    });

    logger.info({ userId }, 'Account deletion completed (PII anonymized)');
  }

  /**
   * Cron helper: tim cac request confirmed va den han.
   */
  async findDueForCompletion(now: Date = new Date()): Promise<DeletionRequest[]> {
    return this.reqRepo
      .createQueryBuilder('dr')
      .where('dr.status = :status', { status: 'confirmed' })
      .andWhere('dr.scheduledDeletionAt IS NOT NULL')
      .andWhere('dr.scheduledDeletionAt <= :now', { now })
      .andWhere('dr.deletedAt IS NULL')
      .getMany();
  }
}
