import type { DataSource, Repository } from 'typeorm';
import { AuditLog } from '../../../database/entities/index.js';
import type { AuditInput, AuditRecorder } from './AuditRecorder.js';

/** Re-export contract để code cũ import `AuditInput` từ đây vẫn chạy. */
export type { AuditInput, AuditRecorder } from './AuditRecorder.js';

export interface AuditStats {
  totalLogs: number;
  last24h: number;
  byAction: Record<string, number>;
  byEntity: Record<string, number>;
  topActors: { actorId: string; count: number }[];
  byDay: { date: string; count: number }[];
}

/**
 * Audit trail — bat buoc cho app suc khoe tam than.
 *
 * QUY TAC: chi luu metadata (diem so, co flags khung hoang khong).
 * Tuyet doi KHONG luu noi dung clinical note / dap an benh nhan.
 *
 * ## Pha 2 — implement `AuditRecorder`
 *
 * `AuditRecorder` là contract dùng chung giữa implementation TypeORM (file
 * này) và implementation Drizzle (`DrizzleAuditService`). Module đã migrate
 * sang Drizzle chỉ cần ghi audit (`record`) → dùng `AuditRecorder`.
 *
 * Phần đọc (`list`, `stats`) vẫn nằm ở đây và sẽ migrate ở Pha 4.
 */
export class AuditService implements AuditRecorder {
  private readonly repo: Repository<AuditLog>;

  constructor(dataSource: DataSource) {
    this.repo = dataSource.getRepository(AuditLog);
  }

  async record(input: AuditInput): Promise<void> {
    const row = this.repo.create({
      id: `au-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      actorId: input.actorId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      metadata: input.metadata ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    });
    await this.repo.save(row);
  }

  async list(filters: { entity?: string; entityId?: string; actorId?: string; userId?: string; from?: string; to?: string; limit?: number }): Promise<AuditLog[]> {
    const qb = this.repo.createQueryBuilder('a');
    if (filters.entity) qb.andWhere('a.entity = :entity', { entity: filters.entity });
    if (filters.entityId) qb.andWhere('a.entityId = :entityId', { entityId: filters.entityId });
    if (filters.actorId) qb.andWhere('a.actorId = :actorId', { actorId: filters.actorId });
    if (filters.userId) {
      // Audit "liên quan tới user": vừa là actor (người thực hiện), vừa là
      // entity_id (đối tượng bị tác động). Dùng cho tab "Hành vi" trên trang
      // detail người dùng.
      qb.andWhere('(a.actorId = :userId OR a.entityId = :userId)', {
        userId: filters.userId,
      });
    }
    if (filters.from) qb.andWhere('a.createdAt >= :from', { from: new Date(filters.from) });
    if (filters.to) qb.andWhere('a.createdAt <= :to', { to: new Date(filters.to + 'T23:59:59.999Z') });

    return qb
      .orderBy('a.createdAt', 'DESC')
      .take(Math.min(filters.limit ?? 100, 500))
      .getMany();
  }

  /** Stats dashboard — admin only. */
  async stats(): Promise<AuditStats> {
    const dayAgo = new Date(Date.now() - 86_400_000);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000);

    const total = await this.repo.count();
    const last24h = await this.repo
      .createQueryBuilder('a')
      .where('a.createdAt >= :day', { day: dayAgo })
      .getCount();

    const byActionRows = await this.repo
      .createQueryBuilder('a')
      .select('a.action', 'action')
      .addSelect('COUNT(*)', 'cnt')
      .groupBy('a.action')
      .orderBy('cnt', 'DESC')
      .limit(20)
      .getRawMany<{ action: string; cnt: string }>();

    const byEntityRows = await this.repo
      .createQueryBuilder('a')
      .select('a.entity', 'entity')
      .addSelect('COUNT(*)', 'cnt')
      .groupBy('a.entity')
      .orderBy('cnt', 'DESC')
      .limit(20)
      .getRawMany<{ entity: string; cnt: string }>();

    const topActorsRows = await this.repo
      .createQueryBuilder('a')
      .select('a.actorId', 'actorId')
      .addSelect('COUNT(*)', 'cnt')
      .where('a.actorId IS NOT NULL')
      .groupBy('a.actorId')
      .orderBy('cnt', 'DESC')
      .limit(10)
      .getRawMany<{ actorId: string; cnt: string }>();

    const byDayRows = await this.repo
      .createQueryBuilder('a')
      .select("FORMAT(a.createdAt, 'yyyy-MM-dd')", 'date')
      .addSelect('COUNT(*)', 'cnt')
      .where('a.createdAt >= :since', { since: thirtyDaysAgo })
      .groupBy("FORMAT(a.createdAt, 'yyyy-MM-dd')")
      .orderBy('date', 'ASC')
      .getRawMany<{ date: string; cnt: string }>();

    return {
      totalLogs: total,
      last24h,
      byAction: Object.fromEntries(byActionRows.map((r) => [r.action, parseInt(r.cnt, 10)])),
      byEntity: Object.fromEntries(byEntityRows.map((r) => [r.entity, parseInt(r.cnt, 10)])),
      topActors: topActorsRows.map((r) => ({ actorId: r.actorId, count: parseInt(r.cnt, 10) })),
      byDay: byDayRows.map((r) => ({ date: r.date, count: parseInt(r.cnt, 10) })),
    };
  }

  /** Xoá audit log cũ hơn ngày chỉ định. Trả về số row đã xoá. */
  async purgeOlderThan(beforeDate: Date): Promise<number> {
    const result = await this.repo
      .createQueryBuilder()
      .delete()
      .from(AuditLog, 'a')
      .where('a.createdAt < :before', { before: beforeDate })
      .execute()
    return result.affected ?? 0
  }

  /**
   * List có date range — dùng cho CSV export.
   * KHÔNG limit ở đây, caller tự truyền limit (max 50,000).
   */
  async listWithDateRange(opts: {
    from: Date;
    to: Date;
    limit: number;
  }): Promise<AuditLog[]> {
    return this.repo
      .createQueryBuilder('a')
      .where('a.createdAt >= :from', { from: opts.from })
      .andWhere('a.createdAt <= :to', { to: opts.to })
      .orderBy('a.createdAt', 'ASC')
      .take(opts.limit)
      .getMany();
  }
}