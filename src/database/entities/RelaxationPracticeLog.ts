import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import type { RelaxationTechnique } from '../../config/constants.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Relaxation — Module 13. */
@Entity('relaxation_practice_logs')
@Index(['clientId', 'practicedAt'])
export class RelaxationPracticeLog extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ type: 'nvarchar', length: 32 })
  technique!: RelaxationTechnique;

  @Column({ name: 'duration_min', type: 'int', default: 10 })
  durationMin!: number;

  @Column({ name: 'practiced_at', type: 'datetime2' })
  practicedAt!: Date;

  @Column({ name: 'self_rated_relief', type: 'int', nullable: true })
  selfRatedRelief!: number | null;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  note!: string | null;
}
