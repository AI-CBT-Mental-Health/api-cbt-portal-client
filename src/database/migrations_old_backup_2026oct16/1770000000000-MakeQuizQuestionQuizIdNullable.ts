import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cho phep `quiz_questions.quiz_id` NULL — cau hoi ngan hang dung chung
 * (`scope = 'global'`) khong thuoc quiz nao.
 *
 * Truoc day cot NOT NULL + FK bat buoc, trong khi seed lai tao cau hoi
 * question-bank voi `quizId: ''` → INSERT fail bang loi FK 547, chan toan bo
 * buoc seed. Doc cau hoi ngan hang van dung qua `scope`, nen `quiz_id` chi la
 * FK hinh thuc voi cau hoi dung chung.
 *
 * `ON DELETE CASCADE` giu nguyen: xoa quiz van xoa cau hoi rieng cua quiz do.
 */
export class MakeQuizQuestionQuizIdNullable implements MigrationInterface {
  name = 'MakeQuizQuestionQuizIdNullable1770000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE quiz_questions DROP CONSTRAINT FK_qqp_quiz');
    await queryRunner.query('ALTER TABLE quiz_questions ALTER COLUMN quiz_id nvarchar(64) NULL');
    await queryRunner.query(`
      ALTER TABLE quiz_questions
      ADD CONSTRAINT FK_qqp_quiz FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Phai xoa cau hoi ngan hang truoc: khong con quiz cha nao de tro toi.
    await queryRunner.query("DELETE FROM quiz_questions WHERE quiz_id IS NULL OR quiz_id = ''");
    await queryRunner.query('ALTER TABLE quiz_questions DROP CONSTRAINT FK_qqp_quiz');
    await queryRunner.query('ALTER TABLE quiz_questions ALTER COLUMN quiz_id nvarchar(64) NOT NULL');
    await queryRunner.query(`
      ALTER TABLE quiz_questions
      ADD CONSTRAINT FK_qqp_quiz FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    `);
  }
}
