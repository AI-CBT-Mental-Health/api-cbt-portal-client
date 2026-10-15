import { Column, Entity, JoinColumn, ManyToOne, Relation } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { Phq9Assessment  } from './Phq9Assessment.js';

/**
 * Cau tra loi tung phan cua PHQ-9.
 * Tach bang con de query duoc muc do tung cau — dac biet cau 9.
 */
@Entity('phq9_responses')
export class Phq9Response extends AppBaseEntity {
  @Column({ name: 'assessment_id', type: 'nvarchar', length: 64 })
  assessmentId!: string;

  @ManyToOne('Phq9Assessment', (assessment) => (assessment as any).responses, {
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'assessment_id' })
  assessment!: Relation<any>;

  @Column({ name: 'question_number', type: 'int' })
  questionNumber!: number;

  /** 0-3 theo thang PHQ-9 chuan. */
  @Column({ type: 'int' })
  value!: number;
}
