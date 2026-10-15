import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';
import type { Phq9Response } from './Phq9Response.js';

@Entity('phq9_assessments')
@Index(['clientId', 'assessedAt'])
export class Phq9Assessment extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ type: 'int' })
  score!: number;

  /** Da chuan hoa hyphen-case. */
  @Column({ type: 'nvarchar', length: 32 })
  severity!: string;

  /** Cau 9 >= 1 → true. Bat buoc can thi khu hoang. */
  @Column({ type: 'bit', default: false })
  crisis!: boolean;

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ name: 'assessed_at', type: 'datetime2' })
  assessedAt!: Date;

  @Column({ name: 'assessed_by', type: 'nvarchar', length: 64, nullable: true })
  assessedById!: string | null;

  @OneToMany('Phq9Response', relationRef('assessment'), { cascade: true })
  responses!: Phq9Response[];
}
