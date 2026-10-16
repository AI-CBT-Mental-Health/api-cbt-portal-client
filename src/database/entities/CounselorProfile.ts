import { Column, Entity, JoinColumn, OneToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';

/** Profile chuyen bien cho counselor. */
@Entity('counselor_profiles')
export class CounselorProfile extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64, unique: true })
  userId!: string;

  @OneToOne('User', relationRef('counselorProfile'), { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'user_id' })
  user!: Relation<User>;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  title!: string | null;

  @Column({ type: 'simple-json', nullable: true })
  specialty!: string[] | null;

  @Column({ type: 'decimal', precision: 2, scale: 1, default: 0 })
  rating!: number;

  @Column({ name: 'total_sessions', type: 'int', default: 0 })
  totalSessions!: number;

  @Column({ name: 'price_per_session', type: 'int', default: 0 })
  pricePerSession!: number;

  @Column({ name: 'experience_years', type: 'int', default: 0 })
  experienceYears!: number;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  bio!: string | null;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  approach!: string | null;

  @Column({ type: 'simple-json', nullable: true })
  languages!: string[] | null;

  @Column({ type: 'simple-json', nullable: true })
  certifications!: string[] | null;

  @Column({ name: 'next_available_at', type: 'datetime2', nullable: true })
  nextAvailableAt!: Date | null;

  /**
   * Bang giao duc — moi phan tu `{ year, degree, institution }`.
   * JSON frontend giu nguyen shape nay nen luu thang vao simple-json
   * thay vi tach thanh nhieu cot (khong co query theo bang cap).
   */
  @Column({ type: 'simple-json', nullable: true })
  education!: Array<{ year: number; degree: string; institution: string }> | null;

  /** Provider Guide p.11 — nhom danh phu hop. */
  @Column({ name: 'population_suitability', type: 'simple-json', nullable: true })
  populationSuitability!: string[] | null;

  /** Bat buoc true neu client can xu ly khung hoang. */
  @Column({ name: 'crisis_competent', type: 'bit', default: false })
  crisisCompetent!: boolean;

  @Column({ name: 'max_severity', type: 'nvarchar', length: 32, nullable: true })
  maxSeverity!: string | null;

  @Column({ name: 'treatment_modalities', type: 'simple-json', nullable: true })
  treatmentModalities!: string[] | null;

  @Column({ name: 'session_formats', type: 'simple-json', nullable: true })
  sessionFormats!: string[] | null;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  location!: string | null;

  @Column({ name: 'response_time', type: 'nvarchar', length: 100, nullable: true })
  responseTime!: string | null;

  @Column({ name: 'course_count', type: 'int', default: 0 })
  courseCount!: number;
}
