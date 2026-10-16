import { Column, Entity, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';
import type { CurriculumSession } from './CurriculumSession.js';

/** Curriculum trieu chung — Provider Guide Appendix B. */
@Entity('treatment_curricula')
export class TreatmentCurriculum extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ name: 'short_title', type: 'nvarchar', length: 255, nullable: true })
  shortTitle!: string | null;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  summary!: string | null;

  @Column({ name: 'target_specialty', type: 'simple-json', nullable: true })
  targetSpecialty!: string[] | null;

  @Column({ name: 'min_severity', type: 'nvarchar', length: 32, default: 'mild' })
  minSeverity!: string;

  @Column({ name: 'max_severity', type: 'nvarchar', length: 32, default: 'severe' })
  maxSeverity!: string;

  @Column({ name: 'population_suitability', type: 'simple-json', nullable: true })
  populationSuitability!: string[] | null;

  @Column({ name: 'session_count', type: 'int', default: 1 })
  sessionCount!: number;

  @Column({ name: 'session_duration_min', type: 'int', default: 50 })
  sessionDurationMin!: number;

  @Column({ type: 'nvarchar', length: 32, default: 'video' })
  format!: string;

  @Column({ type: 'simple-json', nullable: true })
  techniques!: string[] | null;

  /** Nguon tai lieu — vi du "Provider Guide Appendix B - Sample Outline #1". */
  @Column({ type: 'nvarchar', length: 500, nullable: true })
  source!: string | null;

  /** Neu curriculum la ban sao tu template thi tro ve template. */
  @Column({ name: 'template_id', type: 'nvarchar', length: 64, nullable: true })
  templateId!: string | null;

  @Column({ name: 'author_counselor_id', type: 'nvarchar', length: 64, nullable: true })
  authorCounselorId!: string | null;

  @ManyToOne('User', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_counselor_id' })
  authorCounselor!: Relation<User> | null;

  @OneToMany('CurriculumSession', relationRef('curriculum'), { cascade: true })
  sessions!: CurriculumSession[];
}
