import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Problem List — danh sach van de lam sang can giai quyet. */
@Entity('problem_lists')
@Index(['clientId', 'status'])
export class ProblemListItem extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ type: 'nvarchar', length: 1000 })
  item!: string;

  /** 1 = cao nhat. */
  @Column({ type: 'int', default: 3 })
  priority!: number;

  @Column({ type: 'nvarchar', length: 20, default: 'open' })
  status!: 'open' | 'addressed' | 'resolved';

  /** Link sang muc tieu dieu tri neu co. */
  @Column({ name: 'goal_linked', type: 'nvarchar', length: 1000, nullable: true })
  goalLinked!: string | null;

  @Column({ name: 'created_by', type: 'nvarchar', length: 64, nullable: true })
  createdById!: string | null;
}
