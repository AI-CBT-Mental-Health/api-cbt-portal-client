import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Canh bao an toan — tu crisis detector hoac thu cong tu counselor. */
@Entity('alerts')
@Index(['status', 'severity'])
@Index(['clientId'])
export class Alert extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64, nullable: true })
  clientId!: string | null;

  @ManyToOne('User', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User> | null;

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64, nullable: true })
  counselorId!: string | null;

  @Column({ type: 'nvarchar', length: 16, default: 'medium' })
  severity!: 'low' | 'medium' | 'high';

  @Column({ type: 'nvarchar', length: 32, default: 'crisis' })
  type!: string;

  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  description!: string | null;

  /** Thoi diem su kien xay ra. `createdAt` cua base la thoi diem ghi DB. */
  @Column({ name: 'triggered_at', type: 'datetime2', nullable: true })
  triggeredAt!: Date | null;

  @Column({ type: 'nvarchar', length: 20, default: 'pending' })
  status!: 'pending' | 'acknowledged' | 'resolved' | 'dismissed';

  @Column({ name: 'assigned_to', type: 'nvarchar', length: 64, nullable: true })
  assignedToId!: string | null;

  @Column({ name: 'resolution_notes', type: 'nvarchar', length: 2000, nullable: true })
  resolutionNotes!: string | null;

  @Column({ name: 'resolved_at', type: 'datetime2', nullable: true })
  resolvedAt!: Date | null;
}
