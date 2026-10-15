import { Column, Entity, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { Gad7Assessment  } from './Gad7Assessment.js';

@Entity('gad7_responses')
export class Gad7Response extends AppBaseEntity {
  @Column({ name: 'assessment_id', type: 'nvarchar', length: 64 })
  assessmentId!: string;

  @ManyToOne('Gad7Assessment', (assessment) => (assessment as any).responses, {
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'assessment_id' })
  assessment!: Relation<any>

  @Column({ name: 'question_number', type: 'int' })
  questionNumber!: number;

  @Column({ type: 'int' })
  value!: number;
}
