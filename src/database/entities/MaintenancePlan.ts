import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * Maintenance Plan + Relapse Prevention — Module 14 Ending Treatment.
 * Khung session-limited: 4-6 buoi active + booster gian dan.
 */
@Entity('maintenance_plans')
@Index(['clientId'])
export class MaintenancePlan extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  /** Ky tu phong ngua tai phat — 5 cau hoi. */
  @Column({ name: 'relapse_prevention', type: 'simple-json', nullable: true })
  relapsePrevention!: string[] | null;

  /** Lich booster gian dan, ví du [14, 28, 56] ngay. */
  @Column({ name: 'follow_up_intervals', type: 'simple-json', nullable: true })
  followUpIntervals!: number[] | null;

  /** Ky tu quan ly ban than. */
  @Column({ name: 'self_management', type: 'simple-json', nullable: true })
  selfManagement!: string[] | null;

  /** Ngay ket thuc dieu tri. */
  @Column({ name: 'end_date', type: 'date', nullable: true })
  endDate!: string | null;

  @Column({ name: 'total_active_sessions', type: 'int', default: 0 })
  totalActiveSessions!: number;

  @Column({ name: 'created_by', type: 'nvarchar', length: 64, nullable: true })
  createdById!: string | null;
}
