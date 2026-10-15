import { Column, Entity, Index, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { TreatmentCurriculum  } from './TreatmentCurriculum.js';

@Entity('curriculum_sessions')
@Index(['curriculumId', 'number'])
export class CurriculumSession extends AppBaseEntity {
  @Column({ name: 'curriculum_id', type: 'nvarchar', length: 64 })
  curriculumId!: string;

  @ManyToOne('TreatmentCurriculum', (curriculum) => (curriculum as any).sessions, {
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'curriculum_id' })
  curriculum!: Relation<any>

  @Column({ type: 'int' })
  number!: number;

  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ name: 'duration_min', type: 'int', nullable: true })
  durationMin!: number | null;

  @Column({ type: 'simple-json', nullable: true })
  objectives!: string[] | null;

  @Column({ type: 'simple-json', nullable: true })
  agenda!: string[] | null;
}
