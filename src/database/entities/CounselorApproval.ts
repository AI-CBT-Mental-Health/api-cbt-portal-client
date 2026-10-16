import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Don xin phep counselor duoc dua vao he thong. */
@Entity('counselor_approvals')
@Index(['status'])
export class CounselorApproval extends AppBaseEntity {
  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64 })
  counselorId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'counselor_id' })
  counselor!: Relation<User>

  @Column({ type: 'nvarchar', length: 32, default: 'pending' })
  status!: 'pending' | 'approved' | 'rejected';

  @Column({ name: 'reviewed_by', type: 'nvarchar', length: 64, nullable: true })
  reviewedById!: string | null;

  @Column({ name: 'reviewed_at', type: 'datetime2', nullable: true })
  reviewedAt!: Date | null;

  @Column({ type: 'nvarchar', length: 1000, nullable: true })
  reason!: string | null;
}
