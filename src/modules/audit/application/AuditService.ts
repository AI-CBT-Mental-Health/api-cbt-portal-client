import type { DataSource, Repository } from 'typeorm';
import { AuditLog } from '../../../database/entities/index.js';

export interface AuditInput {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  /** CHI ghi metadata khong chua PHI. KHONG luu noi dung lam sang. */
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Audit trail — bat buoc cho app suc khoe tam than.
 *
 * QUY TAC: chi luu metadata (diem so, co flags khung hoang khong).
 * Tuyet doi KHONG luu noi dung clinical note / dap an benh nhan.
 */
export class AuditService {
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

  async list(filters: { entity?: string; entityId?: string; actorId?: string; userId?: string; limit?: number }): Promise<AuditLog[]> {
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

    return qb
      .orderBy('a.createdAt', 'DESC')
      .take(Math.min(filters.limit ?? 100, 500))
      .getMany();
  }
}