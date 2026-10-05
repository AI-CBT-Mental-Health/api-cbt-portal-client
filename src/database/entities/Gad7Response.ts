import { Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { Gad7Assessment } from './Gad7Assessment.js';

@Entity('gad7_responses')
export class Gad7Response extends AppBaseEntity {
  @Column({ name: 'assessment_id', type: 'nvarchar', length: 64 })
  assessmentId!: string;

  @ManyToOne(() => Gad7Assessment, (assessment) => assessment.responses, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'assessment_id' })
  assessment!: Gad7Assessment;

  @Column({ name: 'question_number', type: 'int' })
  questionNumber!: number;

  @Column({ type: 'int' })
  value!: number;
}
