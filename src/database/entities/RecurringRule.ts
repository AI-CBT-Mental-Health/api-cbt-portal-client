import { Column, Entity, OneToMany } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef } from '../utils/relationRef.js';
import type { TherapySession } from './TherapySession.js';

/** Quy tac lap lai buoi hen. */
@Entity('recurring_rules')
export class RecurringRule extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 20, default: 'weekly' })
  frequency!: 'daily' | 'weekly' | 'monthly';

  @Column({ type: 'int', default: 1 })
  interval!: number;

  /** 0-6 (Chu nhat = 0). */
  @Column({ name: 'by_day', type: 'simple-json', nullable: true })
  byDay!: number[] | null;

  @Column({ name: 'time_of_day', type: 'nvarchar', length: 5, nullable: true })
  timeOfDay!: string | null;

  @Column({ name: 'start_date', type: 'date', nullable: true })
  startDate!: string | null;

  @Column({ name: 'end_date', type: 'date', nullable: true })
  endDate!: string | null;

  @Column({ type: 'int', nullable: true })
  count!: number | null;

  @Column({ type: 'simple-json', nullable: true })
  exceptions!: string[] | null;

  @OneToMany('TherapySession', relationRef('recurringRule'))
  sessions!: TherapySession[];
}
