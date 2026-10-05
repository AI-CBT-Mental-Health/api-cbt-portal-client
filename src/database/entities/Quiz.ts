import { Column, Entity, Index, OneToMany } from 'typeorm';
import type { QuizQuestionType } from '../../config/constants.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import { QuizQuestion } from './QuizQuestion.js';

@Entity('quizzes')
export class Quiz extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  description!: string | null;

  /** Diem toi thieu de dat — 0-100. */
  @Column({ name: 'passing_score', type: 'int', default: 70 })
  passingScore!: number;

  @Column({ name: 'show_feedback', type: 'nvarchar', length: 20, default: 'after-submit' })
  showFeedback!: string;

  @OneToMany(() => QuizQuestion, (question) => question.quiz, { cascade: true })
  questions!: QuizQuestion[];
}
