import { Column, Entity, JoinColumn, ManyToOne, OneToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';

/** Profile chuyen bien cho client (benh nhan). */
@Entity('client_profiles')
export class ClientProfile extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64, unique: true })
  userId!: string;

  @OneToOne('User', relationRef('clientProfile'), { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'user_id' })
  user!: Relation<User>;

  @Column({ type: 'int', nullable: true })
  age!: number | null;

  @Column({ type: 'nvarchar', length: 20, nullable: true })
  gender!: string | null;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  occupation!: string | null;

  @Column({ type: 'nvarchar', length: 20, default: 'active' })
  status!: string;

  @Column({ name: 'phq9_score', type: 'int', nullable: true })
  phq9Score!: number | null;

  /** Luu da chuan hoa hyphen-case. Xem normalizeSeverity(). */
  @Column({ type: 'nvarchar', length: 32, nullable: true })
  severity!: string | null;

  @Column({ name: 'last_session_at', type: 'datetime2', nullable: true })
  lastSessionAt!: Date | null;

  @Column({ name: 'total_sessions', type: 'int', default: 0 })
  totalSessions!: number;

  /**
   * Ma an danh cho bao cao tap hop — khoa duy nhat.
   * Cho phep bao cao khong can den danh tinh that cua benh nhan.
   */
  @Column({ name: 'anon_code', type: 'nvarchar', length: 32, unique: true })
  anonCode!: string;

  @Column({ name: 'assigned_counselor_id', type: 'nvarchar', length: 64, nullable: true })
  assignedCounselorId!: string | null;

  @ManyToOne('User', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'assigned_counselor_id' })
  assignedCounselor!: Relation<User> | null;
}
