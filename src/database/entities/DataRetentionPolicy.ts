import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/**
 * DataRetentionPolicy — 1 row / entity quy dinh han luu tru.
 *
 * ADR-002 §10.1 (Phase 10):
 * - Action: 'archive' (move to schema archive) | 'purge' (hard delete) | 'anonymize' (PII redaction).
 * - Retention days tinh tu `cutoffColumn` (mac dinh `created_at`).
 * - `isMedical`: neu true va action=archive, uu tien archive (khong purge).
 *
 * Seed 8 rows trong run-seeds.ts. Admin co the sua qua admin UI (Phase 12+).
 */
@Entity('data_retention_policies')
export class DataRetentionPolicy extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 64, unique: true })
  /** Ten entity: 'chat_messages' | 'audit_logs' | 'alerts' | ... */
  entity!: string;

  @Column({ name: 'retention_days', type: 'int' })
  retentionDays!: number;

  @Column({ type: 'nvarchar', length: 16 })
  action!: 'archive' | 'purge' | 'anonymize';

  @Column({ name: 'is_medical', type: 'bit', default: false })
  isMedical!: boolean;

  /** Cot dung de so sanh voi now() de quyet dinh row nao qua han. */
  @Column({ name: 'cutoff_column', type: 'nvarchar', length: 64, default: 'created_at' })
  cutoffColumn!: string;

  @Column({ name: 'last_run_at', type: 'datetime2', nullable: true })
  lastRunAt!: Date | null;

  @Column({ name: 'last_row_count', type: 'int', nullable: true })
  lastRowCount!: number | null;
}
