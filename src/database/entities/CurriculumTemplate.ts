import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/**
 * Curriculum mau de therapist clone.
 * Nguon: curriculum-templates.json (Provider Guide Appendix B).
 */
@Entity('curriculum_templates')
export class CurriculumTemplate extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 255 })
  name!: string;

  @Column({ name: 'short_title', type: 'nvarchar', length: 255, nullable: true })
  shortTitle!: string | null;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  description!: string | null;

  @Column({ name: 'session_count', type: 'int', default: 1 })
  sessionCount!: number;

  @Column({ name: 'session_duration_min', type: 'int', default: 50 })
  sessionDurationMin!: number;

  @Column({ name: 'min_severity', type: 'nvarchar', length: 32, default: 'mild' })
  minSeverity!: string;

  @Column({ name: 'max_severity', type: 'nvarchar', length: 32, default: 'severe' })
  maxSeverity!: string;

  @Column({ name: 'target_specialty', type: 'simple-json', nullable: true })
  targetSpecialty!: string[] | null;

  @Column({ name: 'population_suitability', type: 'simple-json', nullable: true })
  populationSuitability!: string[] | null;

  @Column({ type: 'simple-json', nullable: true })
  techniques!: string[] | null;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  source!: string | null;

  /** Mang session goc, giu nguyen de clone. */
  @Column({ type: 'simple-json', nullable: true })
  sessions!: Array<{
    number?: number;
    title?: string;
    durationMin?: number | null;
    objectives?: string[];
    agenda?: string[];
    description?: string;
  }> | null;
}
