import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';
import type { HandoutDefinition  } from './HandoutDefinition.js';

/** Ban dien handout da nop. */
@Entity('handout_submissions')
@Index(['clientId', 'handoutId'])
export class HandoutSubmission extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'handout_id', type: 'nvarchar', length: 64 })
  handoutId!: string;

  @ManyToOne('HandoutDefinition', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'handout_id' })
  handout!: Relation<HandoutDefinition>

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  /** Gia tri theo field id. */
  @Column({ type: 'simple-json', nullable: true })
  values!: Record<string, unknown> | null;

  @Column({ type: 'nvarchar', length: 20, default: 'draft' })
  status!: 'draft' | 'submitted' | 'reviewed';

  @Column({ name: 'reviewed_by', type: 'nvarchar', length: 64, nullable: true })
  reviewedById!: string | null;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  feedback!: string | null;
}
