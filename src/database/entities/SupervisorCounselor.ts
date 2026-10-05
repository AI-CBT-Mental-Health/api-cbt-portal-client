import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { User } from './User.js';

/**
 * Bang lien ket M2M giua supervisor va counselor.
 * TypeScript khong ho tro join table implicit, nen phai co entity rieng.
 */
@Entity('supervisor_counselor')
@Index(['supervisorId', 'counselorId'], { unique: true })
export class SupervisorCounselor extends AppBaseEntity {
  @Column({ name: 'supervisor_id', type: 'nvarchar', length: 64 })
  supervisorId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'supervisor_id' })
  supervisor!: User;

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64 })
  counselorId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'counselor_id' })
  counselor!: User;
}
