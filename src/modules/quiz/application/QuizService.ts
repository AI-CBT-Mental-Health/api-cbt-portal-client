/**
 * Quiz — ngân hàng câu hỏi, gán bài, chấm điểm.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Bốn hành vi của TypeORM phải viết tay:
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `@DeleteDateColumn` tự thêm `deleted_at IS NULL` | `isNull(deletedAt)` **tường minh** ở mọi query đọc |
 * | `relations: { quiz: true }` / `{ attempts: true }` | `innerJoin` chỉ ở chỗ **thật sự** cần dữ liệu liên bảng |
 * | `simple-json` (`payload`, `responses`) | `ntext` → `JSON.stringify` khi ghi, `parseJsonObject()` khi đọc |
 * | `dataSource.transaction()` cho gán bài hàng loạt | `withTx` — lỗi 1 client ⇒ rollback cả lô |
 *
 * ## Bảo mật câu hỏi
 *
 * Client **không** được xem đáp án trước khi nộp. `toPublicQuestion(q, false)`
 * xoá các key đáp án khỏi `payload` — giữ đúng hành vi của bản TypeORM.
 * Chỉ khi quiz cho `showFeedback` mới trả payload đầy đủ.
 *
 * ## Vì sao `courseId` có bảng dịch
 *
 * FE lưu slug ngắn (`depression-cbt`) còn DB lưu id đầy đủ
 * (`curriculum-depression-001`). Bản TypeORM dịch 1 chiều khi **trả về** và
 * khi **gán bài**; ta giữ nguyên cả 2 chiều để client không phải sửa.
 */
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db, withTx } from '../../../database/db.js';
import {
  quizAssignments,
  quizAttempts,
  quizQuestions,
  quizzes,
  users,
} from '../../../database/drizzle/schema.js';
import { gradeQuiz } from '../domain/grader.js';
import { FE_COURSE_ID_ALIASES } from '../domain/quizCourseAliases.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';

/** Row `quizzes` đọc từ DB. */
export type QuizRow = typeof quizzes.$inferSelect;
/** Row `quiz_questions` đọc từ DB. */
export type QuizQuestionRow = typeof quizQuestions.$inferSelect;
/** Row `quiz_assignments` đọc từ DB. */
export type QuizAssignmentRow = typeof quizAssignments.$inferSelect;
/** Row `quiz_attempts` đọc từ DB. */
export type QuizAttemptRow = typeof quizAttempts.$inferSelect;

/** Shape 1 bài đã gán trả về cho client. */
export interface QuizAssignmentView {
  id: string;
  createdAt: string;
  updatedAt: string;
  therapistId: string | null;
  clientId: string;
  clientName: string | null;
  courseId: string | null;
  sessionId: number | null;
  quizId: string;
  dueDate: string | null;
  status: string;
  score: number | null;
  maxScore: number | null;
  completedAt: string | null;
  /** FE hiển thị `courseId` để gán bài theo curriculum của buổi học. */
  quizTitle: string | null;
}

/** Kết quả chấm điểm đầy đủ (khi quiz cho feedback). */
export interface GradedAttemptView {
  attemptId: string;
  submittedAt: string | null;
  score: number;
  total: number;
  percent: number;
  passed: boolean;
  perQuestion: unknown[];
  attemptCount: number;
}

export class QuizService {
  constructor(private readonly db: Db) {}

  /* --------------------------------------------------------------- quizzes */

  /** Danh sách quiz + số câu của mỗi quiz. */
  async listQuizzes(): Promise<
    Array<{
      id: string;
      title: string;
      description: string | null;
      passingScore: number;
      showFeedback: string;
      questionCount: number;
    }>
  > {
    const quizRows = await this.db.select().from(quizzes).where(isNull(quizzes.deletedAt));
    const questionRows = await this.db
      .select({ quizId: quizQuestions.quizId })
      .from(quizQuestions)
      .where(isNull(quizQuestions.deletedAt));

    // Đếm theo quiz trong JS thay vì `groupBy` + `count()` — raw SQL của
    // MSSQL trả `count` dạng **string**, ép `Number()` ở mọi nơi rất dễ sót.
    const counts = new Map<string, number>();
    for (const row of questionRows) {
      if (!row.quizId) continue;
      counts.set(row.quizId, (counts.get(row.quizId) ?? 0) + 1);
    }

    return quizRows.map((q) => ({
      id: q.id,
      title: q.title,
      description: q.description,
      passingScore: q.passingScore,
      showFeedback: q.showFeedback,
      questionCount: counts.get(q.id) ?? 0,
    }));
  }

  /**
   * Quiz + câu hỏi để làm bài.
   *
   * Client chỉ được xem quiz **được gán cho mình** — kiểm tra ở đây, không
   * dựa vào route.
   */
  async getQuizForClient(
    quizId: string,
    actor: { id: string; role: string },
  ): Promise<{ quiz: QuizRow; questions: Record<string, unknown>[] }> {
    const quiz = await this.findQuiz(quizId);
    if (!quiz) throw AppError.notFound('quiz');

    if (actor.role === 'client') {
      const assigned = await this.db
        .select({ id: quizAssignments.id })
        .top(1)
        .from(quizAssignments)
        .where(
          and(
            eq(quizAssignments.quizId, quizId),
            eq(quizAssignments.clientId, actor.id),
            isNull(quizAssignments.deletedAt),
          ),
        );
      if (assigned.length === 0) {
        throw AppError.forbidden('Ban chua duoc gan bai kiem tra nay');
      }
    }

    const questions = await this.listQuestions(quizId);
    return { quiz, questions: questions.map((q) => toPublicQuestion(q, false)) };
  }

  /** Câu hỏi của quiz, sắp xếp theo thứ tự tạo. */
  async listQuestions(quizId: string): Promise<QuizQuestionRow[]> {
    return this.db
      .select()
      .from(quizQuestions)
      .where(and(eq(quizQuestions.quizId, quizId), isNull(quizQuestions.deletedAt)))
      .orderBy(asc(quizQuestions.createdAt));
  }

  /* ----------------------------------------------------------- assignments */

  /**
   * Bài đã gán. Client chỉ thấy bài của mình.
   *
   * @param limit - `take` của TypeORM → `.top(limit)`.
   */
  async listAssignments(filter: {
    actorId: string;
    actorRole: string;
    clientId?: string;
    quizId?: string;
    status?: string;
    limit: number;
  }): Promise<QuizAssignmentView[]> {
    const conditions = [isNull(quizAssignments.deletedAt)];

    if (filter.actorRole === 'client') {
      conditions.push(eq(quizAssignments.clientId, filter.actorId));
    } else if (filter.clientId) {
      conditions.push(eq(quizAssignments.clientId, filter.clientId));
    }
    if (filter.quizId) conditions.push(eq(quizAssignments.quizId, filter.quizId));
    if (filter.status) conditions.push(eq(quizAssignments.status, filter.status));

    // `.top()`/`.limit()` **không** tồn tại trên select có `join` ở driver
    // MSSQL của Drizzle 1.0 RC (xem `DashboardService` — cùng lỗi type).
    // Vì vậy tách 2 query: lấy assignment trước (có `.top(limit)`), rồi
    // lấy tiêu đề quiz bằng `IN`.
    const assignmentRows = await this.db
      .select()
      // `.top()` phải gọi **trước** `.from()` — gọi sau `.orderBy()` sẽ không
      // tồn tại (`this.db.select().from().where().top is not a function`).
      .top(filter.limit)
      .from(quizAssignments)
      .where(and(...conditions))
      .orderBy(desc(quizAssignments.createdAt));

    const quizIds = [
      ...new Set(assignmentRows.map((a: QuizAssignmentRow) => a.quizId).filter(Boolean)),
    ];
    const titleRows =
      quizIds.length > 0
        ? await this.db
            .select({ id: quizzes.id, title: quizzes.title })
            .from(quizzes)
            .where(inArray(quizzes.id, quizIds))
        : [];
    const titleById = new Map(titleRows.map((t) => [t.id, t.title]));

    // `quiz_assignments.client_name` là cột denormalized, ghi lúc giao bài.
    // Có thể chứa tên pháp lý (dữ liệu cũ) — luôn tra lại tên hiển thị
    // `Biệt danh (@mã định danh)` từ `users` để không lộ tên thật.
    const clientIds = [
      ...new Set(assignmentRows.map((a: QuizAssignmentRow) => a.clientId).filter(Boolean)),
    ];
    const displayNameByClientId = await this.displayNamesByUserId(clientIds);

    return assignmentRows.map((assignment: QuizAssignmentRow) => ({
      ...assignment,
      clientName: displayNameByClientId.get(assignment.clientId) ?? assignment.clientName,
      // Dịch slug ngắn của FE sang id curriculum đầy đủ.
      courseId: FE_COURSE_ID_ALIASES[assignment.courseId ?? ''] ?? assignment.courseId,
      quizTitle: titleById.get(assignment.quizId) ?? null,
    }));
  }

  /**
   * Map `userId` → tên hiển thị `Biệt danh (@mã định danh)`.
   *
   * Dùng cho mọi nơi hiển thị tên bệnh nhân — bác sĩ không được thấy tên
   * pháp lý, chỉ thấy biệt danh kèm mã định danh để phân biệt người trùng
   * biệt danh.
   */
  private async displayNamesByUserId(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.db
      .select({ id: users.id, nickname: users.nickname, uniqueCode: users.uniqueCode })
      .from(users)
      .where(and(inArray(users.id, userIds), isNull(users.deletedAt)));
    return new Map(
      rows.map((row) => [row.id, formatDisplayIdentity(row.nickname, row.uniqueCode)]),
    );
  }

  /** Chi tiết 1 bài đã gán (kèm quiz + các lần làm). */
  async getAssignment(
    id: string,
    actor: { id: string; role: string },
  ): Promise<{
    assignment: QuizAssignmentRow;
    quiz: QuizRow | null;
    attempts: QuizAttemptRow[];
  }> {
    const rows = await this.db
      .select()
      .top(1)
      .from(quizAssignments)
      .where(and(eq(quizAssignments.id, id), isNull(quizAssignments.deletedAt)));

    const assignment = rows[0];
    if (!assignment) throw AppError.notFound('quiz assignment');

    if (actor.role === 'client' && assignment.clientId !== actor.id) {
      throw AppError.forbidden('Ban chi duoc xem bai cua chinh minh');
    }

    // Tách query quiz riêng: select có `join` thì driver MSSQL không expose
    // `.top()`/`.limit()` (xem `listAssignments`).
    const quiz = await this.findQuiz(assignment.quizId);

    const attempts = await this.listAttempts(id);

    // `client_name` denormalized có thể chứa tên pháp lý (dữ liệu cũ) —
    // thay bằng tên hiển thị `Biệt danh (@mã định danh)`.
    const displayNameByClientId = await this.displayNamesByUserId([assignment.clientId]);
    const clientName = displayNameByClientId.get(assignment.clientId) ?? assignment.clientName;

    return { assignment: { ...assignment, clientName }, quiz, attempts };
  }

  /**
   * Gán bài cho một hoặc nhiều bệnh nhân.
   *
   * Gán trong `withTx`: nếu một client sai làm cả lô rollback, không để lọt
   * ra trạng thái "đã giao cho N/người" mà UI báo thành công.
   */
  async assign(params: {
    quizId: string;
    clientIds: string[];
    clientName: string | null;
    courseId: string | null;
    sessionId: number | null;
    dueDate: string | null;
    allowLateSubmission?: boolean;
    therapistId: string | null;
  }): Promise<QuizAssignmentRow[]> {
    const quiz = await this.findQuiz(params.quizId);
    if (!quiz) throw AppError.notFound('quiz');

    // Loại trùng để một bệnh nhân không nhận 2 bài giống nhất trong cùng lần gán.
    const uniqueClientIds = [...new Set(params.clientIds)];

    // Kiểm tra tồn tại trước khi mở transaction: báo 404 rõ ràng cho client
    // sai thay vì để FK constraint nổ lên thành lỗi 500.
    if (uniqueClientIds.length === 0) {
      throw AppError.validation({}, 'Can it nhat clientId hoac clientIds');
    }
    const foundClients = await this.db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, uniqueClientIds));
    const foundIds = new Set(foundClients.map((u) => u.id));
    const missing = uniqueClientIds.filter((id) => !foundIds.has(id));
    if (missing.length > 0) {
      throw AppError.notFound(`client: ${missing.join(', ')}`);
    }

    const questions = await this.listQuestions(params.quizId);
    const maxScore = questions.reduce((sum, q) => sum + q.points, 0);

    const now = Date.now();
    const courseId = FE_COURSE_ID_ALIASES[params.courseId ?? ''] ?? params.courseId ?? null;

    return withTx(async (tx) => {
      const rows = await tx
        .insert(quizAssignments)
        .output()
        .values(
          uniqueClientIds.map((clientId, index) => ({
            id: `qa-${now}-${index}-${Math.random().toString(36).slice(2, 7)}`,
            therapistId: params.therapistId,
            clientId,
            clientName: params.clientName,
            courseId,
            sessionId: params.sessionId,
            quizId: params.quizId,
            dueDate: params.dueDate,
            allowLateSubmission: params.allowLateSubmission ?? true,
            status: 'assigned',
            score: null,
            maxScore,
            completedAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })),
        );
      return rows;
    });
  }

  /* --------------------------------------------------------------- attempts */

  /**
   * Nộp bài và chấm điểm.
   *
   * Client chỉ nộp được bài của chính mình.
   */
  async submit(params: {
    assignmentId: string;
    answers: Record<string, unknown>;
    startedAt: string | null;
    actor: { id: string; role: string };
  }): Promise<{
    attemptId: string;
    score: number;
    maxScore: number;
    percent: number;
    passed: boolean;
    perQuestion: unknown[];
  }> {
    const assignment = await this.findAssignment(params.assignmentId);
    if (!assignment) throw AppError.notFound('quiz assignment');

    if (params.actor.role === 'client' && assignment.clientId !== params.actor.id) {
      throw AppError.forbidden('Ban chi duoc nop bai cua chinh minh');
    }

    if (
      assignment.allowLateSubmission === false &&
      assignment.dueDate &&
      Date.now() > new Date(assignment.dueDate).getTime()
    ) {
      throw AppError.forbidden('Đã hết hạn nộp bài. Bài tập này không cho phép nộp trễ.');
    }

    const quiz = await this.findQuiz(assignment.quizId);
    const questions = await this.listQuestions(assignment.quizId);
    const result = gradeQuiz(questions.map(toGraderQuestion), params.answers, {
      passingScore: quiz?.passingScore ?? 70,
    });

    const now = new Date().toISOString();
    const attemptId = `qat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    await this.db.insert(quizAttempts).values({
      id: attemptId,
      assignmentId: assignment.id,
      startedAt: params.startedAt,
      submittedAt: now,
      score: result.score,
      maxScore: result.total,
      passed: result.passed,
      // Đáp án bệnh nhân là dữ liệu lâm sàng — chỉ lưu trong DB, không vào log.
      responses: JSON.stringify(params.answers),
      createdAt: now,
      updatedAt: now,
    });

    // Assignment giữ điểm % để danh sách bài nhanh.
    await this.db
      .update(quizAssignments)
      .set({
        status: 'completed',
        score: result.percent,
        maxScore: 100,
        completedAt: now,
        updatedAt: now,
      })
      .where(eq(quizAssignments.id, assignment.id));

    const reveal = quiz?.showFeedback !== 'never';
    return {
      attemptId,
      score: result.score,
      maxScore: result.total,
      percent: result.percent,
      passed: result.passed,
      perQuestion: reveal
        ? result.perQuestion
        : result.perQuestion.map((p) => ({
            id: p.id,
            type: p.type,
            isCorrect: p.isCorrect,
            earned: p.earned,
            points: p.points,
          })),
    };
  }

  /**
   * Chấm lại bài đã nộp.
   *
   * `QuizAttempt` lưu điểm + `responses` nhưng KHÔNG lưu `perQuestion`.
   * Thành viên cần xem chi tiết từng câu để nói chuyện sau buổi, nên phải
   * chấm lại từ `responses` bằng **chính** `gradeQuiz` — dùng bộ chấm thứ hai
   * thì hai bản sẽ lệch nhau ngay thời điểm đầu tiên.
   */
  async getResult(
    assignmentId: string,
    actor: { id: string; role: string },
  ): Promise<GradedAttemptView | { result: null; attemptCount: 0 }> {
    const detail = await this.getAssignment(assignmentId, actor);
    const attempts = [...detail.attempts].sort(
      (a, b) => new Date(b.submittedAt ?? 0).getTime() - new Date(a.submittedAt ?? 0).getTime(),
    );
    const latest = attempts[0] ?? null;

    if (!latest) {
      // Chưa nộp → không phải lỗi, chỉ là chưa có dữ liệu.
      return { result: null, attemptCount: 0 };
    }

    const questions = await this.listQuestions(detail.assignment.quizId);
    const graded = gradeQuiz(questions.map(toGraderQuestion), parseJsonObject(latest.responses), {
      passingScore: detail.quiz?.passingScore ?? 70,
    });
    const reveal = detail.quiz?.showFeedback !== 'never';

    return {
      attemptId: latest.id,
      submittedAt: latest.submittedAt,
      score: graded.score,
      total: graded.total,
      percent: graded.percent,
      passed: graded.passed,
      perQuestion: reveal
        ? graded.perQuestion
        : graded.perQuestion.map((p) => ({
            id: p.id,
            type: p.type,
            isCorrect: p.isCorrect,
            earned: p.earned,
            points: p.points,
          })),
      attemptCount: attempts.length,
    };
  }

  /* ---------------------------------------------------------------- create */

  /** Tạo quiz mới kèm câu hỏi. */
  async createQuiz(params: {
    title: string;
    description: string | null;
    passingScore: number;
    showFeedback: string;
    questions: Array<{
      type: string;
      prompt: string;
      points: number;
      explanation: string | null;
      topic: string | null;
      payload: Record<string, unknown>;
    }>;
    createdBy: string;
  }): Promise<{ id: string; questionCount: number }> {
    const id = `qz-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    await this.db.insert(quizzes).values({
      id,
      title: params.title,
      description: params.description,
      passingScore: params.passingScore,
      showFeedback: params.showFeedback,
      createdAt: now,
      updatedAt: now,
    });

    if (params.questions.length > 0) {
      await this.db.insert(quizQuestions).values(
        params.questions.map((q, index) => ({
          id: `${id}-q${index + 1}`,
          quizId: id,
          type: q.type,
          prompt: q.prompt,
          points: q.points,
          explanation: q.explanation,
          topic: q.topic,
          // Câu của counselor chỉ dành cho chính counselor đó xem.
          scope: params.createdBy,
          payload: JSON.stringify(q.payload),
          // Entity TypeORM: `createdById` → cột DB `created_by`.
          createdBy: params.createdBy,
          createdAt: now,
          updatedAt: now,
        })),
      );
    }

    return { id, questionCount: params.questions.length };
  }

  /* ---------------------------------------------------------------- private */

  /** Quiz theo id (chưa xoá). */
  private async findQuiz(quizId: string): Promise<QuizRow | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(quizzes)
      .where(and(eq(quizzes.id, quizId), isNull(quizzes.deletedAt)));
    return rows[0] ?? null;
  }

  /** Assignment theo id (chưa xoá). */
  private async findAssignment(id: string): Promise<QuizAssignmentRow | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(quizAssignments)
      .where(and(eq(quizAssignments.id, id), isNull(quizAssignments.deletedAt)));
    return rows[0] ?? null;
  }

  /** Các lần làm của 1 assignment, mới nhất trước. */
  private async listAttempts(assignmentId: string): Promise<QuizAttemptRow[]> {
    return this.db
      .select()
      .from(quizAttempts)
      .where(and(eq(quizAttempts.assignmentId, assignmentId), isNull(quizAttempts.deletedAt)))
      .orderBy(desc(quizAttempts.submittedAt));
  }
}

/* ------------------------------------------------------------------ helpers */

/**
 * Câu hỏi gửi cho client phải che đáp án.
 *
 * Chỉ gửi payload khi `reveal` = true (sau khi nộp và quiz cho feedback).
 */
export function toPublicQuestion(q: QuizQuestionRow, reveal: boolean): Record<string, unknown> {
  if (reveal) {
    return {
      id: q.id,
      quizId: q.quizId,
      type: q.type,
      prompt: q.prompt,
      points: q.points,
      explanation: q.explanation,
      topic: q.topic,
      scope: q.scope,
      createdBy: q.createdBy,
      payload: parseJsonObject(q.payload),
      createdAt: q.createdAt,
      updatedAt: q.updatedAt,
    };
  }

  const payload = parseJsonObject(q.payload);
  delete payload.correctOptionId;
  delete payload.correctOptionIds;
  delete payload.correct;
  delete payload.correctOrder;
  delete payload.correctSequence;
  delete payload.correctHotspotIds;
  delete payload.correctAnswers;

  return {
    id: q.id,
    quizId: q.quizId,
    type: q.type,
    prompt: q.prompt,
    points: q.points,
    topic: q.topic,
    payload,
  };
}

/**
 * Row Drizzle → shape mà `gradeQuiz` mong đợi.
 *
 * `gradeQuiz` là hàm thuần đã có test — giữ nguyên contract, chỉ đổi nguồn
 * dữ liệu. `payload` là `ntext` nên phải parse trước.
 */
function toGraderQuestion(q: QuizQuestionRow): {
  id: string;
  type: string;
  prompt: string;
  points: number;
  payload: Record<string, unknown>;
} {
  return {
    id: q.id,
    type: q.type,
    prompt: q.prompt,
    points: q.points,
    payload: parseJsonObject(q.payload),
  };
}

/**
 * `ntext` chứa JSON → object.
 *
 * Nuốt lỗi parse: một câu hỏi có payload hỏng không được làm sập cả endpoint
 * lấy bài làm.
 */
export function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Re-export để route dùng chung bảng dịch `courseId`. */
export { FE_COURSE_ID_ALIASES };
