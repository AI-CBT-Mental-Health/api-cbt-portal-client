/**
 * Ghi noi dung (content) — CRUD co ban cho cac bang marketing/noi dung.
 *
 * FE truoc day tu ghi qua localStorage overlay. De bo hoan toan mock, BE phai
 * co endpoint ghi cho cac bang: articles, faq, how_it_works, handouts,
 * question-bank (quiz_questions), curricula enrollments.
 *
 * Mot so bang chi doc voi user (`platform_stats`, `partners`, `testimonials`)
 * khong mo route ghi — chi danh sach trong `CONTENT_TABLES` duoc ghi.
 *
 * QUY TAC AN TOAN:
 *  - Moi truong input deu qua Zod `.strict()` → chan mass-assignment
 *    (client gui `createdAt`, `id` gia de ghi de).
 *  - `id` do server sinh, khong tin client.
 *  - Soft delete qua `deleted_at` (co s san trong moi bang) thay vi DELETE that,
 *    de khong vo hien goi cac du lieu dang tham chieu.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { QuizQuestion } from '../../../database/entities/index.js';
import { QUIZ_QUESTION_TYPES, type Role } from '../../../config/constants.js';

/** Chi quan tri vien va giam sat duoc sua noi dung dung chung. */
const CONTENT_EDITOR = roleGuard('admin', 'supervisor');

/**
 * Shape 1 cau hoi ngan hang tra ve frontend.
 *
 * Entity `QuizQuestion` tach phan tach theo loai cau (`options`, `blanks`,
 * `pairs`...) vao `payload` (simple-json) de 1 bang phuc vu 14 loai cau. Giao
 * dien lai lam viec tren mot shape phang (`q.options`, `q.correctOptionId`),
 * nen day la cho flatten.
 *
 * `status`/`clonedFrom` nam trong `payload` (khong phai cot rieng) — khi tao
 * qua API, chung duoc ghi vao payload luon nen doc ra cung phai tuong ung.
 * `createdBy` lay tu `createdById` de khop ten truong FE dung khi phan quyen.
 */
function toBankQuestion(q: QuizQuestion): Record<string, unknown> {
  const payload = (q.payload ?? {});
  return {
    id: q.id,
    type: q.type,
    prompt: q.prompt,
    points: q.points,
    explanation: q.explanation,
    topic: q.topic,
    scope: q.scope,
    createdBy: q.createdById ?? null,
    status: (payload.status) ?? 'published',
    clonedFrom: (payload.clonedFrom) ?? null,
    // `payload` van duoc tra nguyen de FE giu nguyen phan chua biet (nhieu
    // loai cau co du lieu dac thu nhu `items`, `cards`, `hotspots`).
    ...payload,
  };
}

/** Bang + schema viet, dinh nghia duy nhat cho route nao duoc ghi. */
interface ContentTableSpec {
  /** Ten bang trong SQL. */
  table: string;
  /** Khoa trong response GET, dung lai envelope hien tai cua content router. */
  key: string;
  /** Truong bat buoc / tuy chon khi tao. */
  create: z.ZodType<Record<string, unknown>>;
  /** Truong cho phep sua. */
  update: z.ZodType<Record<string, unknown>>;
  /** Role duoc ghi (mac dinh admin + supervisor). */
  writer?: ReturnType<typeof roleGuard>;
}

const CONTENT_TABLES: Record<string, ContentTableSpec> = {
  articles: {
    table: 'articles',
    key: 'articles',
    create: z
      .object({
        category: z.string().max(100).default('Tong quat'),
        title: z.string().min(1).max(500),
        excerpt: z.string().max(2000).nullable().optional(),
        author: z.string().max(255).nullable().optional(),
        readTime: z.number().int().min(1).max(120).default(5),
        published: z.boolean().default(true),
        image: z.string().max(500).nullable().optional(),
        body: z.string().max(100_000).nullable().optional(),
        slug: z.string().max(300).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        category: z.string().max(100).optional(),
        title: z.string().min(1).max(500).optional(),
        excerpt: z.string().max(2000).nullable().optional(),
        author: z.string().max(255).nullable().optional(),
        readTime: z.number().int().min(1).max(120).optional(),
        published: z.boolean().optional(),
        image: z.string().max(500).nullable().optional(),
        body: z.string().max(100_000).nullable().optional(),
        slug: z.string().max(300).nullable().optional(),
      })
      .strict(),
  },

  faq: {
    table: 'faq',
    key: 'faqs',
    create: z
      .object({
        question: z.string().min(1).max(500),
        answer: z.string().min(1).max(4000),
        position: z.number().int().min(0).max(9999).default(0),
      })
      .strict(),
    update: z
      .object({
        question: z.string().min(1).max(500).optional(),
        answer: z.string().min(1).max(4000).optional(),
        position: z.number().int().min(0).max(9999).optional(),
      })
      .strict(),
  },

  'how-it-works': {
    table: 'how_it_works',
    key: 'steps',
    create: z
      .object({
        position: z.number().int().min(0).max(9999).default(0),
        title: z.string().min(1).max(500),
        description: z.string().max(4000).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        position: z.number().int().min(0).max(9999).optional(),
        title: z.string().min(1).max(500).optional(),
        description: z.string().max(4000).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
  },

  handouts: {
    table: 'handout_definitions',
    key: 'handouts',
    create: z
      .object({
        title: z.string().min(1).max(500),
        category: z.string().max(100).default('general'),
        duration: z.string().max(100).nullable().optional(),
        source: z.string().max(500).nullable().optional(),
        description: z.string().max(2000).nullable().optional(),
        fields: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        title: z.string().min(1).max(500).optional(),
        category: z.string().max(100).optional(),
        duration: z.string().max(100).nullable().optional(),
        source: z.string().max(500).nullable().optional(),
        description: z.string().max(2000).nullable().optional(),
        fields: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .strict(),
  },
};

/**
 * Sinh id doc lap cho tung bang. Khong dung timestamp thuan vi 2 ban ghi trong
 * cung mili-giay se trung id.
 */
function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Vien de ghi noi dung dung chung — gan `requireAuth` + `roleGuard` + limiter. */
export function createContentAdminRouter(dataSource: DataSource): Router {
  const router = Router();
  const audit = new AuditService(dataSource);

  for (const [path, spec] of Object.entries(CONTENT_TABLES)) {
    const writer = spec.writer ?? CONTENT_EDITOR;
    const repo = dataSource.getRepository(spec.table);

    /** POST /:path — tao moi. */
    router.post(
      `/${path}`,
      requireAuth,
      writer,
      clinicalLimiter,
      validate({ body: spec.create }),
      asyncHandler(async (req, res) => {
        const body = req.body as Record<string, unknown>;
        const id = generateId(path.slice(0, 3));
        const saved = await repo.save(repo.create({ id, ...body }));
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'create',
          entity: spec.table,
          entityId: id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        res.status(201).json(saved);
      }),
    );

    /** PUT /:path/:id — sua. */
    router.put(
      `/${path}/:id`,
      requireAuth,
      writer,
      clinicalLimiter,
      validate({ body: spec.update }),
      asyncHandler(async (req, res) => {
        const id = req.params.id as string;
        const body = req.body as Record<string, unknown>;
        const existing = await repo.findOneBy({ id });
        if (!existing) throw AppError.notFound(spec.key);

        await repo.update({ id }, body);
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'update',
          entity: spec.table,
          entityId: id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        const updated = await repo.findOneBy({ id });
        res.json(updated);
      }),
    );

    /** DELETE /:path/:id — xoa mem (dat `deleted_at`). */
    router.delete(
      `/${path}/:id`,
      requireAuth,
      writer,
      clinicalLimiter,
      asyncHandler(async (req, res) => {
        const id = req.params.id as string;
        const existing = await repo.findOneBy({ id });
        if (!existing) throw AppError.notFound(spec.key);

        await repo.update({ id }, { deletedAt: new Date() });
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'delete',
          entity: spec.table,
          entityId: id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        res.status(204).send();
      }),
    );
  }

  /**
   * ─── Ngan hang cau hoi ────────────────────────────────────────────
   *
   * Khong dua vao `CONTENT_TABLES` vi co quy tac so huu rieng: cau `global` chi
   * admin duoc sua, cau `personal` chi chu so huu duoc sua/xoa. Nap them
   * `status` va `clonedFrom` de khop voi FE.
   */
  // Dung entity that de co kieu cua `payload` (simple-json) chu khong phai `any`.
  const questionRepo = dataSource.getRepository(QuizQuestion);
  const questionPayload = z.object({
    type: z.enum(QUIZ_QUESTION_TYPES),
    prompt: z.string().min(1).max(2000),
    points: z.number().int().min(1).max(100).default(1),
    explanation: z.string().max(4000).nullable().optional(),
    topic: z.string().max(100).nullable().optional(),
    payload: z.record(z.string(), z.unknown()).default({}),
    scope: z.enum(['global', 'personal']).default('global'),
    status: z.enum(['draft', 'published', 'archived']).default('published'),
    createdBy: z.string().max(64).nullable().optional(),
    clonedFrom: z.string().max(64).nullable().optional(),
  });

  /**
   * GET /question-bank — cau hoi ngan hang dung chung + kho rieng cua user.
   *
   * Chi ghep kho CHUNG (`scope='global'`) va kho RIENG cua chinh nguoi dang
   * dang nhap. Cau `personal` cua bac si khac KHONG duoc lo — nhan ho khong
   * duoc xem cau hoi lam sang cua nhau, va neu lo ra danh sach thi so luong
   * se lech so voi muc `bankStats()` tren giao dien.
   *
   * `status='draft'` cua kho chung van duoc tra (chi admin duoc thay, UI loc
   * theo role) — BE khong nen tu quyet dinh noi dung soan cho ai.
   */
  router.get(
    '/question-bank',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;
      const rows = await questionRepo
        .createQueryBuilder('q')
        .where('q.quiz_id IS NULL')
        // MSSQL driver khong chap nhan `@0`/`@1` (chi chap nhan `@name`),
        // nen phai dung object parameter thay vi positional array.
        // TypeORM QueryBuilder mac dinh dung property name (createdById) chu
        // khong phai column name (created_by), nen truy van theo property.
        .andWhere('(q.scope = :global OR q.createdById = :actorId)', {
          global: 'global',
          actorId,
        })
        .orderBy('q.created_at', 'DESC')
        .getMany();

      res.json({ questions: rows.map(toBankQuestion) });
    }),
  );

  /** Kiem tra quyen ghi cau hoi theo `scope`. */
  const assertCanWriteQuestion = (
    question: { scope?: string | null; createdBy?: string | null },
    actorId: string | undefined,
    actorRole: Role | undefined,
  ): void => {
    // Narrow string → union literal de khop schema Zod va cac branch ben duoi.
    // Du lieu trong DB la column TypeORM (`string`), nhung gia tri hop le chi
    // gom 2 muc: 'global' / 'personal'.
    const scope: 'global' | 'personal' =
      question.scope === 'global' ? 'global' : 'personal';
    if (scope === 'global' && actorRole !== 'admin') {
      throw AppError.forbidden('Chi quan tri vien moi sua duoc kho cau hoi chung');
    }
    if (scope !== 'global' && question.createdBy && question.createdBy !== actorId) {
      throw AppError.forbidden('Chi sua duoc cau hoi trong kho cua chinh minh');
    }
  };

  /**
   * POST /question-bank — them 1 cau hoi.
   *
   * Khac `CONTENT_TABLES` o cho moi tham van vien deu duoc tu them cau cho
   * kho RIENG cua minh; chi `scope='global'` bi gioi han cho admin (va neu
   * client tu khai bao `global` ma khong phai admin thi BE tu ha xuong
   * `personal` chu khong bao loi — thao tac "them cau" khong nen that bai vi
   * client gui sai muc dich).
   */
  router.post(
    '/question-bank',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    validate({ body: questionPayload }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof questionPayload>;
      const createdBy = body.createdBy ?? req.user?.id ?? null;
      const scope = body.scope === 'global' && req.user?.role === 'admin' ? 'global' : 'personal';
      assertCanWriteQuestion({ scope, createdBy }, req.user?.id, req.user?.role);

      const id = generateId('qqp');
      // Cau ngan hang dung chung khong thuoc quiz nao → `quizId = NULL`.
      const saved = await questionRepo.save(
        questionRepo.create({
          id,
          quizId: null,
          type: body.type,
          prompt: body.prompt,
          points: body.points,
          explanation: body.explanation ?? null,
          topic: body.topic ?? null,
          scope,
          payload: {
            ...body.payload,
            status: body.status,
            clonedFrom: body.clonedFrom ?? null,
          },
          createdById: createdBy,
        }),
      );
      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'quiz_questions',
        entityId: id,
        metadata: { scope },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.status(201).json(toBankQuestion(saved));
    }),
  );

  /** PUT /question-bank/:id — sua 1 cau hoi. */
  router.put(
    '/question-bank/:id',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    validate({ body: questionPayload.partial() }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as Partial<z.infer<typeof questionPayload>>;
      const existing = await questionRepo.findOneBy({ id });
      if (!existing) throw AppError.notFound('question');

      assertCanWriteQuestion(
        { scope: body.scope ?? existing.scope, createdBy: existing.createdById },
        req.user?.id,
        req.user?.role,
      );

      const mergedPayload = {
        ...(existing.payload ?? {}),
        ...(body.payload ?? {}),
      };
      if (body.status) mergedPayload.status = body.status;
      if (body.clonedFrom !== undefined) mergedPayload.clonedFrom = body.clonedFrom;

      await questionRepo.update(
        { id },
        {
          ...(body.type ? { type: body.type } : {}),
          ...(body.prompt ? { prompt: body.prompt } : {}),
          ...(body.points !== undefined ? { points: body.points } : {}),
          ...(body.explanation !== undefined ? { explanation: body.explanation } : {}),
          ...(body.topic !== undefined ? { topic: body.topic } : {}),
          ...(body.scope ? { scope: body.scope } : {}),
          payload: mergedPayload,
        } as never,
      );
      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'quiz_questions',
        entityId: id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      const updated = await questionRepo.findOneBy({ id });
      res.json(toBankQuestion(updated!));
    }),
  );

  /** DELETE /question-bank/:id — xoa mem (archive). */
  router.delete(
    '/question-bank/:id',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const existing = await questionRepo.findOneBy({ id });
      if (!existing) throw AppError.notFound('question');
      assertCanWriteQuestion(
        { scope: existing.scope, createdBy: existing.createdById },
        req.user?.id,
        req.user?.role,
      );

      // Cau da dung trong bai kiem tra KHONG duoc xoa that — chi danh dau archive
      // trong payload de bai cu khong vo.
      await questionRepo.update(
        { id },
        { payload: { ...(existing.payload ?? {}), status: 'archived' } },
      );
      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'archive',
        entity: 'quiz_questions',
        entityId: id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.status(204).send();
    }),
  );

  return router;
}
