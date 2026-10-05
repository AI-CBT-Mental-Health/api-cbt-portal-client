import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/**
 * Audit log — bat buoc cho app suc khoe tam than (HITAA/HIPAA-like).
 * KHONG luu noi dung clinical note (notes/answer/values/content).
 */
@Entity('audit_logs')
@Index(['entity', 'entityId'])
@Index(['actorId', 'createdAt'])
export class AuditLog extends AppBaseEntity {
  @Column({ name: 'actor_id', type: 'nvarchar', length: 64, nullable: true })
  actorId!: string | null;

  @Column({ type: 'nvarchar', length: 64 })
  action!: string;

  @Column({ type: 'nvarchar', length: 64 })
  entity!: string;

  @Column({ name: 'entity_id', type: 'nvarchar', length: 64 })
  entityId!: string;

  /** Metadata toi thieu de audit, KHONG chua noi dung lam sang. */
  @Column({ type: 'simple-json', nullable: true })
  metadata!: Record<string, unknown> | null;

  @Column({ name: 'ip_address', type: 'nvarchar', length: 64, nullable: true })
  ipAddress!: string | null;

  @Column({ name: 'user_agent', type: 'nvarchar', length: 500, nullable: true })
  userAgent!: string | null;
}