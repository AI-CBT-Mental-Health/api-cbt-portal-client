import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import type { QuizQuestionType } from '../../config/constants.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { Quiz } from './Quiz.js';

/**
 * Cau hoi quiz. `type` la discriminator cho 14 loai cau
 * (mcq, multi, truefalse, matching, fillblank, ordering, wordbank,
 * flashcard, hotspot, likert, audio, video, memory, wheel).
 *
 * Payload khac nhau theo tung loai luu trong `payload` simple-json;
 * khoi logic cham diem xem quizGrader.js cua frontend.
 */
@Entity('quiz_questions')
@Index(['quizId'])
@Index(['type'])
export class QuizQuestion extends AppBaseEntity {
  /**
   * Quiz chua cau nay. NULL cho cau hoi ngan hang dung chung (`scope='global'`)
   * — cau do khong thuoc quiz nao, dung de counselor tu tao bai kiem tra.
   */
  @Column({ name: 'quiz_id', type: 'nvarchar', length: 64, nullable: true })
  quizId!: string | null;

  @ManyToOne('Quiz', relationRef('questions'), { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'quiz_id' })
  quiz!: Relation<Quiz>

  @Column({ type: 'nvarchar', length: 16 })
  type!: QuizQuestionType;

  @Column({ type: 'nvarchar', length: 2000 })
  prompt!: string;

  /** Diem cau nay. */
  @Column({ type: 'int', default: 1 })
  points!: number;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  explanation!: string | null;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  topic!: string | null;

  /** 'global' hoac ten counselor — phan quyen quiz. */
  @Column({ type: 'nvarchar', length: 64, default: 'global' })
  scope!: string;

  /**
   * Payload tuy loai cau:
   * - mcq/truefalse/likert: { options: [{id,label}], correctOptionId }
   * - multi: { options, correctOptionIds[] }
   * - matching: { pairs: [{left,right}] }
   * - fillblank/wordbank: { answer, acceptedAnswers[] }
   * - ordering: { items[] }
   * - hotspot/audio/video/memory/wheel/flashcard: dac biet theo tung loai
   */
  @Column({ type: 'simple-json', nullable: true })
  payload!: Record<string, unknown> | null;

  @Column({ name: 'created_by', type: 'nvarchar', length: 64, nullable: true })
  createdById!: string | null;
}
