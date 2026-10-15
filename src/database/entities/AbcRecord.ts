import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * ABC Functional Assessment (Functional Analysis of Behavior).
 * A: su kich kich hoat | B: su nghi/hien huong | C: hau qua cam xuc + hanh vi.
 * Bien the D: thay the sau khi can thiep lai.
 */
@Entity('abc_records')
@Index(['clientId', 'createdAt'])
export class AbcRecord extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  /** A — activating event. */
  @Column({ name: 'activating_event', type: 'nvarchar', length: 2000, nullable: true })
  activatingEvent!: string | null;

  /** B — beliefs / thoughts. */
  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  thoughts!: string | null;

  /** C — hieu qua cam xuc. */
  @Column({ name: 'consequences_emotions', type: 'simple-json', nullable: true })
  consequencesEmotions!: string[] | null;

  /** C — hieu qua hanh vi. */
  @Column({ name: 'consequences_behaviors', type: 'simple-json', nullable: true })
  consequencesBehaviors!: string[] | null;

  /** C — hieu qua the chat. */
  @Column({ name: 'consequences_physical', type: 'simple-json', nullable: true })
  consequencesPhysical!: string[] | null;

  /** D — cam xuc thay the sau can thiep. */
  @Column({ name: 'd_alternative_emotions', type: 'simple-json', nullable: true })
  dAlternativeEmotions!: string[] | null;

  /** D — hanh vi thay the sau can thiep. */
  @Column({ name: 'd_alternative_behaviors', type: 'simple-json', nullable: true })
  dAlternativeBehaviors!: string[] | null;

  /** Dinh huong suy nghi phuc vu can bang ho cam xuc. */
  @Column({ name: 'reasoning_direction', type: 'nvarchar', length: 2000, nullable: true })
  reasoningDirection!: string | null;

  @Column({ name: 'task_type', type: 'nvarchar', length: 16, default: 'original' })
  taskType!: 'original' | 'variation';

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ name: 'created_by', type: 'nvarchar', length: 64, nullable: true })
  createdById!: string | null;
}
