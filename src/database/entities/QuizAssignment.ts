import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { User } from './User.js';
import { Quiz } from './Quiz.js';
import { QuizAttempt } from './QuizAttempt.js';

/** Gan quiz cho client. */
@Entity('quiz_assignments')
@Index(['clientId', 'status'])
export class QuizAssignment extends AppBaseEntity {
  @Column({ name: 'therapist_id', type: 'nvarchar', length: 64, nullable: true })
  therapistId!: string | null;

  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id' })
  client!: User;

  @Column({ name: 'client_name', type: 'nvarchar', length: 255, nullable: true })
  clientName!: string | null;

  @Column({ name: 'course_id', type: 'nvarchar', length: 64, nullable: true })
  courseId!: string | null;

  @Column({ name: 'session_id', type: 'int', nullable: true })
  sessionId!: number | null;

  @Column({ name: 'quiz_id', type: 'nvarchar', length: 64 })
  quizId!: string;

  @ManyToOne(() => Quiz, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'quiz_id' })
  quiz!: Quiz;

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

  @OneToMany(() => QuizAttempt, (attempt) => attempt.assignment, { cascade: true })
  attempts!: QuizAttempt[];
}
