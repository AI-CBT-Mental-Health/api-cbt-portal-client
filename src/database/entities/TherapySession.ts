import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';
import type { RecurringRule  } from './RecurringRule.js';

/** Buoi dieu tri / buoi hoc. */
@Entity('therapy_sessions')
@Index(['clientId', 'scheduledAt'])
@Index(['counselorId', 'scheduledAt'])
export class TherapySession extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64, nullable: true })
  clientId!: string | null;

  @ManyToOne('User', { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User> | null;

  @Column({ name: 'client_name', type: 'nvarchar', length: 255, nullable: true })
  clientName!: string | null;

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64, nullable: true })
  counselorId!: string | null;

  @ManyToOne('User', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'counselor_id' })
  counselor!: Relation<User> | null;

  @Column({ name: 'course_id', type: 'nvarchar', length: 64, nullable: true })
  courseId!: string | null;

  @Column({ name: 'session_number', type: 'int', nullable: true })
  sessionNumber!: number | null;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  title!: string | null;

  /** datetime2 — giu doc phan mili giay cho buoi hen. */
  @Column({ name: 'scheduled_at', type: 'datetime2', nullable: true })
  scheduledAt!: Date | null;

  @Column({ name: 'duration_min', type: 'int', default: 50 })
  durationMin!: number;

  @Column({ type: 'nvarchar', length: 20, default: 'scheduled' })
  status!: 'scheduled' | 'proposed' | 'in_progress' | 'completed' | 'cancelled' | 'no-show';

  @Column({ type: 'nvarchar', length: 20, default: 'video' })
  type!: string;

  @Column({ name: 'video_url', type: 'nvarchar', length: 500, nullable: true })
  videoUrl!: string | null;

  /** Ghi chu lam sang — KHONG duoc ghi vao application log. */
  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  notes!: string | null;

  @Column({ name: 'recurring_rule_id', type: 'nvarchar', length: 64, nullable: true })
  recurringRuleId!: string | null;

  @ManyToOne('RecurringRule', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'recurring_rule_id' })
  recurringRule!: Relation<RecurringRule> | null;
}
