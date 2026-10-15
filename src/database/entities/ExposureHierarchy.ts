import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import type { ExposureType } from '../../config/constants.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Fear Hierarchy (chuoi khu hoang) — Provider Guide Module 14. */
@Entity('exposure_hierarchies')
@Index(['clientId'])
export class ExposureHierarchy extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'site', type: 'nvarchar', length: 500, nullable: true })
  site!: string | null;

  @Column({ name: 'situational_type', type: 'nvarchar', length: 16, default: 'in-vivo' })
  situationalType!: ExposureType;

  /** 0-100 — Subjective Units of Distress. */
  @Column({ name: 'suds_before', type: 'int', default: 50 })
  sudsBefore!: number;

  @Column({ name: 'suds_after', type: 'int', nullable: true })
  sudsAfter!: number | null;

  @Column({ name: 'suds_peak', type: 'int', nullable: true })
  sudsPeak!: number | null;

  /** Hanh vi an toan duoc su dung (nhu tranh chay, phong tranh). */
  @Column({ name: 'safety_behaviors', type: 'simple-json', nullable: true })
  safetyBehaviors!: string[] | null;

  @Column({ name: 'exercise_date', type: 'datetime2', nullable: true })
  exerciseDate!: Date | null;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  note!: string | null;

  @Column({ name: 'is_completed', type: 'bit', default: false })
  isCompleted!: boolean;
}
