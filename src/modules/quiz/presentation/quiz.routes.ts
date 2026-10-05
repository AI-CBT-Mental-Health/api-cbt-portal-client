/**
 * Quiz module — ngan hang cau hoi, gan bai, cham diem.
 *
 * Client chi lam bai duoc bai duoc gan cho chinh minh va KHONG duoc xem
 * dap an truocc khi nop. `payload` cua cau chi duoc gui khi da nop xong va
 * quiz cho phep feedback (`showFeedback`).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { Quiz, QuizAssignment, QuizAttempt, QuizQuestion, User } from '../../../database/entities/index.js';
import { gradeQuiz } from '../domain/grader.js';
import { QUIZ_QUESTION_TYPES } from '../../../config/constants.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

/**
 * `quiz-assignments.json` cua FE luu slug ngan (`depression-cbt`) trong khi
 * curriculum trong DB dung id day du. Seed giu nguyen gia tri nen route dich 1
 * chieu de FE khong phai ghep 2 he id bang tay.
 */
const FE_COURSE_ID_ALIASES: Record<string, string> = {
  'depression-cbt': 'curriculum-depression-001',
  'anxiety-cbt': 'curriculum-anxiety-001',
  'ptsd-cbt': 'curriculum-panic-ptsd-001',
};

const listQuizSchema = z.object({
  quizId: z.string().max(64).optional(),
  clientId: z.string().max(64).optional(),
  // Gia tri phai khop `QuizAssignment.status` va `CK_qa_status` trong migration.
  status: z.enum(['assigned', 'in_progress', 'completed']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Gán bài cho một hoặc nhiều bệnh nhân.
 *
 * `clientId` giữ lại để tương thích ngược với client cũ; `clientIds` dùng khi
 * gán cả nhóm. Ưu tiên `clientIds` khi có, nếu không mới dùng `clientId`.
 */
const assignSchema = z
  .object({
    quizId: z.string().min(1).max(64),
    clientId: z.string().min(1).max(64).optional(),
    clientIds: z.array(z.string().min(1).max(64)).min(1).max(200).optional(),
    clientName: z.string().max(255).nullable().optional(),
    courseId: z.string().max(64).nullable().optional(),
    sessionId: z.number().int().nullable().optional(),
    dueDate: z.coerce.date().nullable().optional(),
  })
  .refine((b) => b.clientId || b.clientIds, {
    message: 'Can it nhat clientId hoac clientIds',
    path: ['clientId'],
  });

const submitSchema = z.object({
  assignmentId: z.string().min(1).max(64),
  answers: z.record(z.string(), z.unknown()),
  startedAt: z.coerce.date().optional(),
});

const questionSchema = z.object({
  type: z.enum(QUIZ_QUESTION_TYPES),
  prompt: z.string().min(1).max(2000),
  points: z.number().int().min(1).max(100).default(1),
  explanation: z.string().max(4000).nullable().optional(),
  topic: z.string().max(100).nullable().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});

const createQuizSchema = z.object({
  title: z.string().min(1).max(500),
  description: z.string().max(2000).nullable().optional(),
  passingScore: z.number().int().min(0).max(100).default(70),
  showFeedback: z.enum(['always', 'after-submit', 'never']).default('after-submit'),
  questions: z.array(questionSchema).min(1),
});

/**
 * Cau hoi gui cho client phai che dap an.
 * Chi gui payload khi `reveal` = true (sau khi nop va quiz cho feedback).
 */
function toPublicQuestion(q: QuizQuestion, reveal: boolean): Record<string, unknown> {
  if (reveal) return { ...q };
  const payload = { ...(q.payload ?? {}) };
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

export function createQuizRouter(dataSource: DataSource): Router {
  const router = Router();
  const quizRepo = dataSource.getRepository(Quiz);
  const questionRepo = dataSource.getRepository(QuizQuestion);
  const assignmentRepo = dataSource.getRepository(QuizAssignment);
  const attemptRepo = dataSource.getRepository(QuizAttempt);
  const userRepo = dataSource.getRepository(User);
  const audit = new AuditService(dataSource);

  /** GET /api/v1/quizzes — danh sach quiz + so cau. */
  router.get(
    '/',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (_req, res) => {
      const quizzes = await quizRepo.find({ relations: { questions: true } });
      res.json({
        quizzes: quizzes.map((q) => ({
          id: q.id,
          title: q.title,
          description: q.description,
          passingScore: q.passingScore,
          showFeedback: q.showFeedback,
          questionCount: q.questions?.length ?? 0,
        })),
      });
    }),
  );

  /** GET /api/v1/quizzes/assignments — bai duoc gan. Client chi thay cua minh. */
  router.get(
    '/assignments',
    requireAuth,
    ALL_ROLES,
    validate({ query: listQuizSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listQuizSchema> }).validatedQuery;

      const where: Record<string, unknown> = {};
      if (req.user!.role === 'client') {
        where.clientId = req.user!.id;
      } else if (q.clientId) {
        where.clientId = q.clientId;
      }
      if (q.quizId) where.quizId = q.quizId;
      if (q.status) where.status = q.status;

      const assignments = await assignmentRepo.find({
        where: where as never,
        relations: { quiz: true },
        order: { createdAt: 'DESC' },
        take: q.limit,
      } as never);

      res.json({
        assignments: assignments.map((a) => ({
          ...a,
          // FE hien `courseId` de gan bai theo curriculum cua buoi hoc.
          courseId: FE_COURSE_ID_ALIASES[a.courseId ?? ''] ?? a.courseId,
          quizTitle: a.quiz?.title ?? null,
        })),
      });
    }),
  );

  /**
   * GET /api/v1/quizzes/:id — lay cau hoi de lam bai.
   * Client chi duoc xem cau cua quiz duoc gan cho minh.
   */
  router.get(
    '/:id',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const quizId = req.params.id as string;
      const quiz = await quizRepo.findOneBy({ id: quizId });
      if (!quiz) throw AppError.notFound('quiz');

      if (req.user!.role === 'client') {
        const assigned = await assignmentRepo.exists({
          where: { quizId, clientId: req.user!.id },
        });
        if (!assigned) {
          throw AppError.forbidden('Ban chua duoc gan bai kiem tra nay');
        }
      }

      const questions = await questionRepo.find({
        where: { quizId },
        order: { createdAt: 'ASC' },
      });

      res.json({
        quiz: {
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          passingScore: quiz.passingScore,
          showFeedback: quiz.showFeedback,
        },
        questions: questions.map((q) => toPublicQuestion(q, false)),
      });
    }),
  );

  /** POST /api/v1/quizzes/assign — counselor gan bai cho 1 hoac nhieu client. */
  router.post(
    '/assign',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: assignSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof assignSchema>;

      if (!(await quizRepo.exists({ where: { id: body.quizId } }))) {
        throw AppError.notFound('quiz');
      }

      // `clientIds` (gán cả nhóm) được ưu tiên; fallback `clientId` cho client cũ.
      const clientIds = body.clientIds ?? (body.clientId ? [body.clientId] : []);
      // Loại trùng để một bệnh nhân không nhận 2 bài giống nhất trong cùng lần gán.
      const uniqueClientIds = [...new Set(clientIds)];

      // Kiểm tra tồn tại trước khi mở transaction: báo 404 rõ ràng cho client
      // sai thay vì để FK constraint nổ lên thành lỗi 500.
      const foundClients = await userRepo
        .createQueryBuilder('u')
        .where('u.id IN (:...ids)', { ids: uniqueClientIds })
        .getMany();
      const foundIds = new Set(foundClients.map((u) => u.id));
      const missing = uniqueClientIds.filter((id) => !foundIds.has(id));
      if (missing.length > 0) {
        throw AppError.notFound(`client: ${missing.join(', ')}`);
      }

      const questions = await questionRepo.find({ where: { quizId: body.quizId } });
      const maxScore = questions.reduce((sum, q) => sum + q.points, 0);

      // Gán trong transaction: nếu một client sai làm cả lô rollback, không để
      // lọt ra trạng thái "đã giao cho N/người" mà UI báo thành công.
      const therapistId = req.user?.id ?? null;
      const now = Date.now();
      const assignments = await dataSource.transaction(async (manager) => {
        const created = await manager.getRepository(QuizAssignment).save(
          uniqueClientIds.map((clientId, index) =>
            manager.getRepository(QuizAssignment).create({
              id: `qa-${now}-${index}-${Math.random().toString(36).slice(2, 7)}`,
              therapistId,
              clientId,
              clientName: body.clientName ?? null,
              courseId: FE_COURSE_ID_ALIASES[body.courseId ?? ''] ?? body.courseId ?? null,
              sessionId: body.sessionId ?? null,
              quizId: body.quizId,
              dueDate: body.dueDate ?? null,
              status: 'assigned',
              score: null,
              maxScore,
              completedAt: null,
            }),
          ),
        );
        return created;
      });

      await audit.record({
        actorId: therapistId,
        action: 'create',
        entity: 'quiz_assignment',
        entityId: body.quizId,
        metadata: {
          quizId: body.quizId,
          clientCount: assignments.length,
          clientIds: uniqueClientIds,
          maxScore,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Giữ nguyên shape cũ (object đơn) khi gán 1 người để client cũ không vỡ.
      res.status(201).json(
        assignments.length === 1
          ? assignments[0]
          : { assignments, count: assignments.length },
      );
    }),
  );

  /**
   * POST /api/v1/quizzes/submit — cham diem lan lam bai.
   * Client chi nop duoc bai cua chinh minh.
   */
  router.post(
    '/submit',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: submitSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof submitSchema>;

      const assignment = await assignmentRepo.findOne({
        where: { id: body.assignmentId },
        relations: { quiz: true },
      });
      if (!assignment) throw AppError.notFound('quiz assignment');

      if (req.user!.role === 'client' && assignment.clientId !== req.user!.id) {
        throw AppError.forbidden('Ban chi duoc nop bai cua chinh minh');
      }

      const questions = await questionRepo.find({ where: { quizId: assignment.quizId } });
      const result = gradeQuiz(
        questions,
        body.answers,
        { passingScore: assignment.quiz?.passingScore ?? 70 },
      );

      const attemptId = `qat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const attempt = await attemptRepo.save(
        attemptRepo.create({
          id: attemptId,
          assignmentId: assignment.id,
          startedAt: body.startedAt ?? null,
          submittedAt: new Date(),
          score: result.score,
          maxScore: result.total,
          passed: result.passed,
          // Dap an benh nhan la du lieu lam sang — chi luu trong DB, khong vao log.
          responses: body.answers,
        }),
      );

      // Assignment giu diem % de danh sach bai nhanh.
      await assignmentRepo.update(
        { id: assignment.id },
        {
          status: 'completed',
          score: result.percent,
          maxScore: 100,
          completedAt: new Date(),
        } as never,
      );

      const reveal = assignment.quiz?.showFeedback !== 'never';

      res.status(201).json({
        attemptId: attempt.id,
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
      });
    }),
  );

  /** POST /api/v1/quizzes — counselor tao quiz moi kem 14 loai cau. */
  router.post(
    '/',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: createQuizSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createQuizSchema>;
      const id = `qz-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const quiz = await quizRepo.save(
        quizRepo.create({
          id,
          title: body.title,
          description: body.description ?? null,
          passingScore: body.passingScore,
          showFeedback: body.showFeedback,
        }),
      );

      await questionRepo.save(
        body.questions.map((q, index) =>
          questionRepo.create({
            id: `${id}-q${index + 1}`,
            quizId: id,
            type: q.type,
            prompt: q.prompt,
            points: q.points,
            explanation: q.explanation ?? null,
            topic: q.topic ?? null,
            // Cau cua counselor chi danh cho chinh counselor do xem.
            scope: req.user!.id,
            payload: q.payload,
            createdById: req.user!.id ?? null,
          }),
        ),
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'quiz',
        entityId: id,
        metadata: { questionCount: body.questions.length },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json({ ...quiz, questionCount: body.questions.length });
    }),
  );

  /** GET /api/v1/quizzes/assignments/:id — chi tiet bai + cac lan lam. */
  router.get(
    '/assignments/:id',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const assignment = await assignmentRepo.findOne({
        where: { id },
        relations: { quiz: true, attempts: true },
      });
      if (!assignment) throw AppError.notFound('quiz assignment');

      if (req.user!.role === 'client' && assignment.clientId !== req.user!.id) {
        throw AppError.forbidden('Ban chi duoc xem bai cua chinh minh');
      }

      res.json({ assignment });
    }),
  );

  /**
   * GET /api/v1/quizzes/assignments/:id/result — cham lai bai da nop.
   *
   * Van de: `QuizAttempt` luu diem + `responses` nhung KHONG luu `perQuestion`.
   * Tham vien can xem chi tiet tung cau de ngoi chuyen sau buoi, nen phai cham
   * lai tu `responses` bang chinh `gradeQuiz` — dung bo cham, khong viet them
   * mot `gradeQuiz` thu hai (hai ban se lech nhau ngay thoi diem dau tien).
   *
   * Khi quiz `showFeedback='never'` thi bo `userAnswer`/`correctAnswer` khoi
   * ket qua — benh nhan khong duoc xem dap an, va tham vien cung khong nen
   * xem duoc thay benh nhan.
   */
  router.get(
    '/assignments/:id/result',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const assignment = await assignmentRepo.findOne({
        where: { id },
        relations: { quiz: true, attempts: true },
      });
      if (!assignment) throw AppError.notFound('quiz assignment');

      if (req.user!.role === 'client' && assignment.clientId !== req.user!.id) {
        throw AppError.forbidden('Ban chi duoc xem ket qua cua chinh minh');
      }

      const attempts = [...(assignment.attempts ?? [])].sort(
        (a, b) => new Date(b.submittedAt ?? 0).getTime() - new Date(a.submittedAt ?? 0).getTime(),
      );
      const latest = attempts[0] ?? null;

      if (!latest) {
        // Chua nop → khong phai loi, chi la chua co du lieu.
        res.json({ result: null, attemptCount: 0 });
        return;
      }

      const questions = await questionRepo.find({
        where: { quizId: assignment.quizId },
        order: { createdAt: 'ASC' },
      });
      const graded = gradeQuiz(questions, latest.responses, {
        passingScore: assignment.quiz?.passingScore ?? 70,
      });
      const reveal = assignment.quiz?.showFeedback !== 'never';

      res.json({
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
      });
    }),
  );

  return router;
}
