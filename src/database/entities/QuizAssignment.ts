import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';
import type { Quiz } from './Quiz.js';
import type { QuizAttempt } from './QuizAttempt.js';

/** Gan quiz cho client. */
@Entity('quiz_assignments')
@Index(['clientId', 'status'])
export class QuizAssignment extends AppBaseEntity {
  @Column({ name: 'therapist_id', type: 'nvarchar', length: 64, nullable: true })
  therapistId!: string | null;

  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'client_name', type: 'nvarchar', length: 255, nullable: true })
  clientName!: string | null;

  @Column({ name: 'course_id', type: 'nvarchar', length: 64, nullable: true })
  courseId!: string | null;

  @Column({ name: 'session_id', type: 'int', nullable: true })
  sessionId!: number | null;

  @Column({ name: 'quiz_id', type: 'nvarchar', length: 64 })
  quizId!: string;

  @ManyToOne('Quiz', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'quiz_id' })
  quiz!: Relation<Quiz>

  @Column({ name: 'due_date', type: 'datetime2', nullable: true })
  dueDate!: Date | null;

  @Column({ type: 'nvarchar', length: 20, default: 'assigned' })
  status!: 'assigned' | 'in_progress' | 'completed';

  @Column({ type: 'int', nullable: true })
  score!: number | null;

  @Column({ name: 'max_score', type: 'int', nullable: true })
  maxScore!: number | null;

  @Column({ name: 'completed_at', type: 'datetime2', nullable: true })
  completedAt!: Date | null;

  @OneToMany('QuizAttempt', relationRef('assignment'), { cascade: true })
  attempts!: QuizAttempt[];
}
