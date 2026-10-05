import { Column, Entity, JoinColumn, OneToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { User } from './User.js';

@Entity('admin_profiles')
export class AdminProfile extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64, unique: true })
  userId!: string;

  @OneToOne(() => User, (user) => user.adminProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  department!: string | null;

  @Column({ type: 'nvarchar', length: 1000, nullable: true })
  note!: string | null;
}
