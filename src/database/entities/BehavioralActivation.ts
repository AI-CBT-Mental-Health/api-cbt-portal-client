import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Behavioral Activation — Module 11. */
@Entity('behavioral_activations')
@Index(['clientId', 'scheduledFor'])
export class BehavioralActivation extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ type: 'nvarchar', length: 1000 })
  activity!: string;

  /** Thang 0-10 nhu chi dinh. */
  @Column({ type: 'int', default: 0 })
  mastery!: number;

  @Column({ type: 'int', default: 0 })
  pleasure!: number;

  @Column({ name: 'scheduled_for', type: 'datetime2', nullable: true })
  scheduledFor!: Date | null;

  @Column({ name: 'completed_at', type: 'datetime2', nullable: true })
  completedAt!: Date | null;

  @Column({ name: 'is_completed', type: 'bit', default: false })
  isCompleted!: boolean;

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ type: 'nvarchar', length: 1000, nullable: true })
  note!: string | null;
}
