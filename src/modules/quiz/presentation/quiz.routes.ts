/**
 * Quiz module — ngân hàng câu hỏi, gán bài, chấm điểm.
 *
 * Client chỉ làm bài được bài được gán cho chính mình và KHÔNG được xem
 * đáp án trước khi nộp. `payload` của câu chỉ được gửi khi đã nộp xong và
 * quiz cho phép feedback (`showFeedback`).
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Route giờ chỉ validate → gọi `QuizService` → trả DTO. Trước đây chứa
 * `createQueryBuilder().getMany()`, `relations: { quiz: true }` và các
 * transaction gán bài hàng loạt. Xem `QuizService.ts` cho bảng ánh xạ đầy đủ
 * hành vi TypeORM → Drizzle.
 */
import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { type Db } from '../../../database/db.js';
import { QuizService } from '../application/QuizService.js';
import { QUIZ_QUESTION_TYPES } from '../../../config/constants.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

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
    allowLateSubmission: z.boolean().optional(),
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

export function createQuizRouter(db: Db): Router {
  const router = Router();
  const service = new QuizService(db);
  const audit = new DrizzleAuditService(db);

  /** GET /api/v1/quizzes — danh sach quiz + so cau. */
  router.get(
    '/',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (_req, res) => {
      const quizzes = await service.listQuizzes();
      res.json({ quizzes });
    }),
  );

  /** GET /api/v1/quizzes/assignments — bai duoc gan. Client chi thay cua minh. */
  router.get(
    '/assignments',
    requireAuth,
    ALL_ROLES,
    validate({ query: listQuizSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listQuizSchema> })
        .validatedQuery;

      const assignments = await service.listAssignments({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        clientId: q.clientId,
        quizId: q.quizId,
        status: q.status,
        limit: q.limit,
      });

      res.json({ assignments });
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
      const { quiz, questions } = await service.getQuizForClient(req.params.id as string, {
        id: req.user!.id,
        role: req.user!.role,
      });
      res.json({
        quiz: {
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          passingScore: quiz.passingScore,
          showFeedback: quiz.showFeedback,
        },
        questions,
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
      const therapistId = req.user?.id ?? null;

      // `clientIds` (gán cả nhóm) được ưu tiên; fallback `clientId` cho client cũ.
      const clientIds = body.clientIds ?? (body.clientId ? [body.clientId] : []);

      const assignments = await service.assign({
        quizId: body.quizId,
        clientIds,
        clientName: body.clientName ?? null,
        courseId: body.courseId ?? null,
        sessionId: body.sessionId ?? null,
        dueDate: body.dueDate ? body.dueDate.toISOString() : null,
        allowLateSubmission: body.allowLateSubmission,
        therapistId,
      });

      await audit.record({
        actorId: therapistId,
        action: 'create',
        entity: 'quiz_assignment',
        entityId: body.quizId,
        metadata: {
          quizId: body.quizId,
          clientCount: assignments.length,
          clientIds: [...new Set(clientIds)],
          maxScore: assignments[0]?.maxScore ?? 0,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Giữ nguyên shape cũ (object đơn) khi gán 1 người để client cũ không vỡ.
      res
        .status(201)
        .json(
          assignments.length === 1 ? assignments[0] : { assignments, count: assignments.length },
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

      const result = await service.submit({
        assignmentId: body.assignmentId,
        answers: body.answers,
        startedAt: body.startedAt ? body.startedAt.toISOString() : null,
        actor: { id: req.user!.id, role: req.user!.role },
      });

      res.status(201).json(result);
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

      const created = await service.createQuiz({
        title: body.title,
        description: body.description ?? null,
        passingScore: body.passingScore,
        showFeedback: body.showFeedback,
        questions: body.questions.map((q) => ({
          type: q.type,
          prompt: q.prompt,
          points: q.points,
          explanation: q.explanation ?? null,
          topic: q.topic ?? null,
          payload: q.payload,
        })),
        createdBy: req.user!.id,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'quiz',
        entityId: created.id,
        metadata: { questionCount: created.questionCount },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json({
        id: created.id,
        title: body.title,
        description: body.description ?? null,
        passingScore: body.passingScore,
        showFeedback: body.showFeedback,
        questionCount: created.questionCount,
      });
    }),
  );

  /** GET /api/v1/quizzes/assignments/:id — chi tiet bai + cac lan lam. */
  router.get(
    '/assignments/:id',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const detail = await service.getAssignment(req.params.id as string, {
        id: req.user!.id,
        role: req.user!.role,
      });

      res.json({
        assignment: {
          ...detail.assignment,
          quiz: detail.quiz,
          attempts: detail.attempts,
        },
      });
    }),
  );

  /**
   * GET /api/v1/quizzes/assignments/:id/result — cham lai bai da nop.
   *
   * Van de: `QuizAttempt` luu diem + `responses` nhug KHONG luu `perQuestion`.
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
      const result = await service.getResult(req.params.id as string, {
        id: req.user!.id,
        role: req.user!.role,
      });
      res.json(result);
    }),
  );

  return router;
}
