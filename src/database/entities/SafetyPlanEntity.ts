import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Stanley-Brown Safety Plan — 6 buoc. Provider Guide p.47 + p.135. */
@Entity('safety_plans')
@Index(['clientId', 'isActive'])
export class SafetyPlanEntity extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'warning_signs', type: 'simple-json', nullable: true })
  warningSigns!: string[] | null;

  @Column({ name: 'internal_coping', type: 'simple-json', nullable: true })
  internalCoping!: string[] | null;

  @Column({ name: 'social_distractions', type: 'simple-json', nullable: true })
  socialDistractions!: string[] | null;

  @Column({ name: 'support_contacts', type: 'simple-json', nullable: true })
  supportContacts!: string[] | null;

  @Column({ name: 'professional_contacts', type: 'simple-json', nullable: true })
  professionalContacts!: string[] | null;

  @Column({ name: 'lethal_means', type: 'simple-json', nullable: true })
  lethalMeans!: string[] | null;

  @Column({ name: 'reasons_to_live', type: 'simple-json', nullable: true })
  reasonsToLive!: string[] | null;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  location!: string | null;

  @Column({ name: 'emergency_contact', type: 'nvarchar', length: 50, nullable: true })
  emergencyContact!: string | null;

  @Column({ name: 'completion_percent', type: 'int', default: 0 })
  completionPercent!: number;

  /** Chi mot plan active tai mot thoi diem. */
  @Column({ name: 'is_active', type: 'bit', default: true })
  isActive!: boolean;

  @Column({ name: 'created_by', type: 'nvarchar', length: 64, nullable: true })
  createdById!: string | null;
}
