import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Keo lai benh nhan vao mot curriculum. */
@Entity('enrollments')
@Index(['clientId', 'curriculumId'])
export class Enrollment extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'curriculum_id', type: 'nvarchar', length: 64 })
  curriculumId!: string;

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64, nullable: true })
  counselorId!: string | null;

  @Column({ type: 'nvarchar', length: 20, default: 'active' })
  status!: 'active' | 'completed' | 'paused' | 'dropped';

  /** 0-100 */
  @Column({ type: 'int', default: 0 })
  progress!: number;

  @Column({ name: 'started_at', type: 'datetime2', nullable: true })
  startedAt!: Date | null;
}
