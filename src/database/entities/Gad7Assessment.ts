import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';
import type { Gad7Response } from './Gad7Response.js';

/**
 * GAD-7 — bao lo au (Generalized Anxiety Disorder 7-item).
 * Instrument chuan vang theo Provider Guide p.57, chua co o frontend.
 */
@Entity('gad7_assessments')
@Index(['clientId', 'assessedAt'])
export class Gad7Assessment extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ type: 'int' })
  score!: number;

  @Column({ type: 'nvarchar', length: 32 })
  severity!: string;

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ name: 'assessed_at', type: 'datetime2' })
  assessedAt!: Date;

  @Column({ name: 'assessed_by', type: 'nvarchar', length: 64, nullable: true })
  assessedById!: string | null;

  @OneToMany('Gad7Response', relationRef('assessment'), { cascade: true })
  responses!: Gad7Response[];
}
