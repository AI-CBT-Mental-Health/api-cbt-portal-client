import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * Thought Record — bai lam chuan cua CBT.
 * 3 cot: su kien | suy ngh | cam xuc. 7 cot them su kien->dong ket qua ->
 * tam quan trung thap -> suy nghi thay the -> muc do cam xuc truoc/sau.
 */
@Entity('thought_records')
@Index(['clientId', 'createdAt'])
export class ThoughtRecord extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ type: 'nvarchar', length: 16, default: '3col' })
  kind!: '3col' | '7col';

  /** A: Sieu kich — su kich. */
  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  event!: string | null;

  /** B: Su nghi tu dong. */
  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  automaticThoughts!: string | null;

  /** C: Cam xuc / hau qua. */
  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  emotions!: string | null;

  /** Muc do cam xuc truoc — thang 0-100. */
  @Column({ name: 'mood_before', type: 'int', nullable: true })
  moodBefore!: number | null;

  @Column({ name: 'mood_after', type: 'int', nullable: true })
  moodAfter!: number | null;

  /** Gia doan trung thap. */
  @Column({ name: 'intermediate_beliefs', type: 'simple-json', nullable: true })
  intermediateBeliefs!: string[] | null;

  /** Gia doan loi — cot E cua 7-column Thought Record. */
  @Column({ name: 'core_belief', type: 'nvarchar', length: 1000, nullable: true })
  coreBelief!: string | null;

  /** 11 ma chuan, xem COGNITIVE_DISTORTIONS. */
  @Column({ name: 'cognitive_distortions', type: 'simple-json', nullable: true })
  cognitiveDistortions!: string[] | null;

  @Column({ name: 'evidence_for', type: 'nvarchar', length: 4000, nullable: true })
  evidenceFor!: string | null;

  @Column({ name: 'evidence_against', type: 'nvarchar', length: 4000, nullable: true })
  evidenceAgainst!: string | null;

  /** Xac nhan suc manh cua suy nghi thay the. */
  @Column({ name: 'balanced_thoughts', type: 'nvarchar', length: 4000, nullable: true })
  balancedThoughts!: string | null;

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ name: 'created_by', type: 'nvarchar', length: 64, nullable: true })
  createdById!: string | null;
}
