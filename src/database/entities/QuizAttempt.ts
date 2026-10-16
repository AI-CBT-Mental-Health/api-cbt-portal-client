import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { QuizAssignment } from './QuizAssignment.js';

/** Lan lam bai cua client. */
@Entity('quiz_attempts')
@Index(['assignmentId'])
export class QuizAttempt extends AppBaseEntity {
  @Column({ name: 'assignment_id', type: 'nvarchar', length: 64 })
  assignmentId!: string;

  @ManyToOne('QuizAssignment', relationRef('attempts'), {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'assignment_id' })
  assignment!: Relation<QuizAssignment>

  @Column({ name: 'started_at', type: 'datetime2', nullable: true })
  startedAt!: Date | null;

  @Column({ name: 'submitted_at', type: 'datetime2', nullable: true })
  submittedAt!: Date | null;

  @Column({ type: 'int', nullable: true })
  score!: number | null;

  @Column({ name: 'max_score', type: 'int', nullable: true })
  maxScore!: number | null;

  @Column({ type: 'bit', default: false })
  passed!: boolean;

  /**
   * Tra loi theo question id. Khoi cham diem doc payload cua tung loai cau
   * — xem quizGrader.js cua frontend.
   */
  @Column({ type: 'simple-json', nullable: true })
  responses!: Record<string, unknown> | null;
}
