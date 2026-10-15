import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Bai tap (homework) gan cho benh nhan. */
@Entity('exercises')
@Index(['clientId', 'status'])
export class Exercise extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64, nullable: true })
  counselorId!: string | null;

  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  description!: string | null;

  @Column({ name: 'due_date', type: 'date', nullable: true })
  dueDate!: string | null;

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ type: 'nvarchar', length: 20, default: 'assigned' })
  status!: 'assigned' | 'in_progress' | 'submitted' | 'graded';

  @Column({ name: 'submitted_at', type: 'datetime2', nullable: true })
  submittedAt!: Date | null;

  @Column({ type: 'simple-json', nullable: true })
  answer!: Record<string, unknown> | null;

  @Column({ name: 'grade_score', type: 'int', nullable: true })
  gradeScore!: number | null;

  @Column({ name: 'grade_feedback', type: 'nvarchar', length: 2000, nullable: true })
  gradeFeedback!: string | null;

  @Column({ name: 'graded_by', type: 'nvarchar', length: 64, nullable: true })
  gradedById!: string | null;
}
