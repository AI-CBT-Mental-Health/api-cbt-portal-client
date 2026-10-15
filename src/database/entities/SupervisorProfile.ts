import { Column, Entity, JoinColumn, OneToMany, OneToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';
import type { SupervisorCounselor } from './SupervisorCounselor.js';

@Entity('supervisor_profiles')
export class SupervisorProfile extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64, unique: true })
  userId!: string;

  @OneToOne('User', relationRef('supervisorProfile'), { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'user_id' })
  user!: Relation<User>;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  title!: string | null;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  bio!: string | null;

  @Column({ type: 'simple-json', nullable: true })
  specialties!: string[] | null;

  @OneToMany('SupervisorCounselor', relationRef('supervisor'))
  counselorLinks!: SupervisorCounselor[];
}
