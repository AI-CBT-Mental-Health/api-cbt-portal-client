import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import type { SolvedStep } from '../../config/constants.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Problem Solving theo SOLVED — Module 12. */
@Entity('problem_solving_records')
@Index(['clientId', 'createdAt'])
export class ProblemSolvingRecord extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'solved_step', type: 'nvarchar', length: 1, default: 'S' })
  solvedStep!: SolvedStep;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  situation!: string | null;

  @Column({ name: 'options_considered', type: 'simple-json', nullable: true })
  optionsConsidered!: string[] | null;

  @Column({ name: 'chosen_solution', type: 'nvarchar', length: 2000, nullable: true })
  chosenSolution!: string | null;

  @Column({ name: 'implementation_status', type: 'nvarchar', length: 20, default: 'pending' })
  implementationStatus!: 'pending' | 'in_progress' | 'done';

  @Column({ name: 'implementation_note', type: 'nvarchar', length: 2000, nullable: true })
  implementationNote!: string | null;

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;
}
