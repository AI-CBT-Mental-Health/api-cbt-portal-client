import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * Case Conceptualization — Provider Guide p.30.
 * Quy trinh 3 buoc: assess → clinical hypothesis + treatment plan → cultural fit.
 */
@Entity('case_conceptualizations')
@Index(['clientId', 'createdAt'])
export class CaseConceptualization extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64 })
  counselorId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'counselor_id' })
  counselor!: Relation<User>

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  // 8 truong theo Provider p.30
  @Column({ name: 'early_experiences', type: 'nvarchar', length: 4000, nullable: true })
  earlyExperiences!: string | null;

  @Column({ name: 'environmental_stressors', type: 'simple-json', nullable: true })
  environmentalStressors!: string[] | null;

  @Column({ name: 'core_beliefs', type: 'simple-json', nullable: true })
  coreBeliefs!: string[] | null;

  @Column({ name: 'automatic_thoughts', type: 'simple-json', nullable: true })
  automaticThoughts!: string[] | null;

  @Column({ name: 'physical_symptoms', type: 'simple-json', nullable: true })
  physicalSymptoms!: string[] | null;

  @Column({ name: 'behavior', type: 'simple-json', nullable: true })
  behavior!: string[] | null;

  @Column({ name: 'feelings_emotions', type: 'simple-json', nullable: true })
  feelingsEmotions!: string[] | null;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  situation!: string | null;

  // Buoc 2: gia thuyen + ke hoach dieu tri
  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  hypothesis!: string | null;

  @Column({ name: 'treatment_plan', type: 'simple-json', nullable: true })
  treatmentPlan!: string[] | null;

  // Buoc 3: phu hop van hoa (Module 5 Cultural Considerations)
  @Column({ name: 'cultural_fit', type: 'nvarchar', length: 4000, nullable: true })
  culturalFit!: string | null;
}
