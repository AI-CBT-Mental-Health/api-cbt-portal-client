/**
 * Ghi noi dung (content) — CRUD co ban cho cac bang marketing/noi dung.
 *
 * FE truoc day tu ghi qua localStorage overlay. De bo hoan toan mock, BE phai
 * co endpoint ghi cho cac bang noi dung landing (articles, faq, how_it_works,
 * handouts, partners, testimonials, courses, platform_stats, crisis_resources)
 * + ngan hang cau hoi (quiz_questions).
 *
 * QUY TAC AN TOAN:
 *  - Moi truong input deu qua Zod `.strict()` → chan mass-assignment.
 *  - `id` do server sinh, khong tin client.
 *  - Soft delete qua `deleted_at` (co s san trong moi bang).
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
    ...payload,
  };
}

/** Bang + schema viet, dinh nghia duy nhat cho route nao duoc ghi. */
interface ContentTableSpec {
  table: string;
  key: string;
  create: z.ZodType<Record<string, unknown>>;
  update: z.ZodType<Record<string, unknown>>;
  writer?: ReturnType<typeof roleGuard>;
}

/**
 * Schema 1 field trong handout: FE trao đổi với dạng array of
 * {key, label, type, required?, placeholder?}. Schema cu (z.record) không
 * khớp dữ liệu thật trong DB — fix ngày 19/10/2026 khi smoke test Part 4.
 */
const handoutFieldSchema = z.object({
  key: z.string().min(1).max(100),
  label: z.string().min(1).max(255),
  type: z.string().min(1).max(50),
  required: z.boolean().optional(),
  placeholder: z.string().max(500).optional(),
}).strict();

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
        imagePublicId: z.string().max(200).nullable().optional(),
        body: z.string().max(20_000).nullable().optional(),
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
        imagePublicId: z.string().max(200).nullable().optional(),
        body: z.string().max(20_000).nullable().optional(),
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
        fields: z.array(handoutFieldSchema).max(50).optional(),
      })
      .strict(),
    update: z
      .object({
        title: z.string().min(1).max(500).optional(),
        category: z.string().max(100).optional(),
        duration: z.string().max(100).nullable().optional(),
        source: z.string().max(500).nullable().optional(),
        description: z.string().max(2000).nullable().optional(),
        fields: z.array(handoutFieldSchema).max(50).optional(),
      })
      .strict(),
  },

  partners: {
    table: 'partners',
    key: 'partners',
    writer: roleGuard('admin'),
    create: z
      .object({
        name: z.string().min(1).max(255),
        logo: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        url: z.string().max(500).nullable().optional(),
        type: z
          .enum(['government', 'international', 'academic', 'association'])
          .default('association'),
      })
      .strict(),
    update: z
      .object({
        name: z.string().min(1).max(255).optional(),
        logo: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        url: z.string().max(500).nullable().optional(),
        type: z
          .enum(['government', 'international', 'academic', 'association'])
          .optional(),
      })
      .strict(),
  },

  testimonials: {
    table: 'testimonials',
    key: 'testimonials',
    writer: roleGuard('admin'),
    create: z
      .object({
        name: z.string().min(1).max(255),
        role: z.string().max(255).nullable().optional(),
        content: z.string().max(4000).nullable().optional(),
        rating: z.number().int().min(1).max(5).default(5),
        avatar: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        name: z.string().min(1).max(255).optional(),
        role: z.string().max(255).nullable().optional(),
        content: z.string().max(4000).nullable().optional(),
        rating: z.number().int().min(1).max(5).optional(),
        avatar: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
      })
      .strict(),
  },

  courses: {
    table: 'courses',
    key: 'courses',
    create: z
      .object({
        title: z.string().min(1).max(500),
        subtitle: z.string().max(500).nullable().optional(),
        image: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        price: z.number().int().min(0).default(0),
        priceLabel: z.string().max(100).nullable().optional(),
        originalPrice: z.string().max(100).nullable().optional(),
        category: z.string().max(100).nullable().optional(),
        level: z.string().max(100).nullable().optional(),
        description: z.string().max(4000).nullable().optional(),
        outcomes: z.array(z.string()).nullable().optional(),
        duration: z.string().max(100).nullable().optional(),
        sessions: z.number().int().nullable().optional(),
        certificate: z.boolean().default(false),
        featured: z.boolean().default(false),
        counselorId: z.string().max(64).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        title: z.string().min(1).max(500).optional(),
        subtitle: z.string().max(500).nullable().optional(),
        image: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        price: z.number().int().min(0).optional(),
        priceLabel: z.string().max(100).nullable().optional(),
        originalPrice: z.string().max(100).nullable().optional(),
        category: z.string().max(100).nullable().optional(),
        level: z.string().max(100).nullable().optional(),
        description: z.string().max(4000).nullable().optional(),
        outcomes: z.array(z.string()).nullable().optional(),
        duration: z.string().max(100).nullable().optional(),
        sessions: z.number().int().nullable().optional(),
        certificate: z.boolean().optional(),
        featured: z.boolean().optional(),
        counselorId: z.string().max(64).nullable().optional(),
      })
      .strict(),
  },

  counselors: {
    table: 'counselor_profiles',
    key: 'counselors',
    writer: roleGuard('admin'),
    create: z
      .object({
        userId: z.string().min(1).max(64),
        title: z.string().max(255).nullable().optional(),
        specialty: z.array(z.string()).nullable().optional(),
        bio: z.string().max(4000).nullable().optional(),
        pricePerSession: z.number().int().min(0).default(0),
        experienceYears: z.number().int().min(0).default(0),
        approach: z.string().max(255).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        certifications: z.array(z.string()).nullable().optional(),
        crisisCompetent: z.boolean().default(false),
        maxSeverity: z.string().max(32).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        title: z.string().max(255).nullable().optional(),
        specialty: z.array(z.string()).nullable().optional(),
        bio: z.string().max(4000).nullable().optional(),
        pricePerSession: z.number().int().min(0).optional(),
        experienceYears: z.number().int().min(0).optional(),
        approach: z.string().max(255).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        certifications: z.array(z.string()).nullable().optional(),
        crisisCompetent: z.boolean().optional(),
        maxSeverity: z.string().max(32).nullable().optional(),
      })
      .strict(),
  },

  'platform-stats': {
    table: 'platform_stats',
    key: 'stats',
    writer: roleGuard('admin'),
    create: z
      .object({
        key: z.string().min(1).max(64),
        value: z.number().int().default(0),
        suffix: z.string().max(20).nullable().optional(),
        label: z.string().min(1).max(255),
        source: z.string().max(255).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        value: z.number().int().optional(),
        suffix: z.string().max(20).nullable().optional(),
        label: z.string().min(1).max(255).optional(),
        source: z.string().max(255).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
  },

  'crisis-resources': {
    table: 'crisis_resources',
    key: 'hotlines',
    create: z
      .object({
        name: z.string().min(1).max(255),
        phone: z.string().min(1).max(64),
        availability: z.string().max(100).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        region: z.string().max(100).nullable().optional(),
        type: z
          .enum(['emergency', 'mental-health', 'crisis', 'support', 'youth', 'women', 'other'])
          .default('mental-health'),
        description: z.string().max(2000).nullable().optional(),
        published: z.boolean().default(true),
      })
      .strict(),
    update: z
      .object({
        name: z.string().min(1).max(255).optional(),
        phone: z.string().min(1).max(64).optional(),
        availability: z.string().max(100).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        region: z.string().max(100).nullable().optional(),
        type: z
          .enum(['emergency', 'mental-health', 'crisis', 'support', 'youth', 'women', 'other'])
          .optional(),
        description: z.string().max(2000).nullable().optional(),
        published: z.boolean().optional(),
      })
      .strict(),
  },
};

/**
 * Sinh id doc lap cho tung bang.
 */
function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Vien de ghi noi dung dung chung — gan `requireAuth` + `roleGuard` + limiter. */
export function createContentAdminRouter(dataSource: DataSource): Router {
  const router = Router();
  const audit = new AuditService(dataSource);

  /**
   * ─── Reorder bang noi dung co truong `position` ────────────────
   *
   * Hien tai chi co 2 bang dung UI kéo-tha de sap xep lai: `faq` va
   * `how_it_works`.
   *
   * QUAN TRONG: Block nay DUOC DAT TRUOC vong lap CONTENT_TABLES de cac
   * route `PUT /:path/_reorder` duoc dang ky TRUOC `PUT /:path/:id`.
   * Express 5 (path-to-regexp v8) match route theo thu tu dang ky, KHONG
   * co co che "route cu the thang route co param". Neu `_reorder` dang ky
   * sau `:id`, request `PUT /faq/_reorder` se match nham vao
   * `PUT /faq/:id` voi `:id = "_reorder"`, sau do Zod schema `.strict()`
   * cua `faq.update` reject key `ids` → 422 Unprocessable Entity.
   *
   * Noi cac endpoint nay ngoai CONTENT_TABLES vi:
   *   - Chi 1 so bang co column `position`
   *   - Hanh vi reorder giong nhau giua cac bang
   *   - Them bang moi chi can push vao REORDER_TABLES, khong sua route
   */
  const REORDER_TABLES: ReadonlyArray<{ path: string; table: string; key: string }> = [
    { path: 'faq', table: 'faq', key: 'faqs' },
    { path: 'how-it-works', table: 'how_it_works', key: 'steps' },
  ];

  // `.passthrough()` de tranh reject neu client gui them field phu (vd tu
  // update cu). Chi can `ids` la du lieu de thuc hien reorder.
  // `.min(1)` chan ids = [] (no-op, gay SQL `IN ()` invalid) va ids missing.
  const reorderSchema = z
    .object({
      ids: z.array(z.string().min(1)).min(1, 'Danh sach id khong duoc rong'),
    })
    .passthrough();

  for (const { path, table, key } of REORDER_TABLES) {
    router.put(
      `/${path}/_reorder`,
      requireAuth,
      CONTENT_EDITOR,
      clinicalLimiter,
      validate({ body: reorderSchema }),
      asyncHandler(async (req, res) => {
        const ids = (req.body as { ids: string[] }).ids;
        const repo = dataSource.getRepository(table);

        // Verify tat ca id ton tai (chua soft-delete) — tranh stale id.
        const existing = (await repo
          .createQueryBuilder('r')
          .where('r.id IN (:...ids)', { ids })
          .andWhere('r.deleted_at IS NULL')
          .getMany()) as Array<{ id: string }>;
        if (existing.length !== ids.length) {
          throw AppError.validation(
            { providedIds: ids, foundIds: existing.map((r) => r.id) },
            'Mot so muc khong ton tai hoac da bi xoa',
          );
        }

        // Gan position 0..N-1, transaction de all-or-nothing.
        await dataSource.transaction(async (tx) => {
          const r = tx.getRepository(table);
          for (let i = 0; i < ids.length; i++) {
            await r.update({ id: ids[i] }, { position: i });
          }
        });

        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'reorder',
          entity: table,
          // `entity_id` column la nvarchar(64) — ids.join(',') co the vuot
          // qua (vd 10 items × ~8 chars = 79 chars). Truncate de khong bi
          // TDS protocol mismatch (`0xE7` error). Day du thong tin van
          // duoc luu trong `metadata` (nvarchar(max)).
          entityId: ids.length <= 4 ? ids.join(',') : `${ids.length} items`,
          metadata: { ids },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });

        res.json({ [key]: { success: true, count: ids.length } });
      }),
    );
  }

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

        // Slug uniqueness check (chi ap dung cho cac spec co `slug`).
        const incomingSlug = body.slug;
        if (typeof incomingSlug === 'string' && incomingSlug.length > 0) {
          const dup = await repo
            .createQueryBuilder('r')
            .where('r.slug = :slug AND r.deleted_at IS NULL', { slug: incomingSlug })
            .getOne();
          if (dup) {
            throw AppError.conflict(`Slug "${incomingSlug}" đã được dùng cho bài viết khác`);
          }
        }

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

        // Slug uniqueness check khi sua.
        const incomingSlug = body.slug;
        if (typeof incomingSlug === 'string' && incomingSlug.length > 0) {
          const dup = await repo
            .createQueryBuilder('r')
            .where('r.slug = :slug AND r.id != :id AND r.deleted_at IS NULL', {
              slug: incomingSlug,
              id,
            })
            .getOne();
          if (dup) {
            throw AppError.conflict(`Slug "${incomingSlug}" đã được dùng cho bài viết khác`);
          }
        }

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
   * Khong dua vao `CONTENT_TABLES` vi co quy tac so huu rieng.
   */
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

  router.get(
    '/question-bank',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;
      const rows = await questionRepo
        .createQueryBuilder('q')
        .where('q.quiz_id IS NULL')
        .andWhere('(q.scope = :global OR q.createdById = :actorId)', {
          global: 'global',
          actorId,
        })
        .orderBy('q.created_at', 'DESC')
        .getMany();

      res.json({ questions: rows.map(toBankQuestion) });
    }),
  );

  const assertCanWriteQuestion = (
    question: { scope?: string | null; createdBy?: string | null },
    actorId: string | undefined,
    actorRole: Role | undefined,
  ): void => {
    const scope: 'global' | 'personal' =
      question.scope === 'global' ? 'global' : 'personal';
    if (scope === 'global' && actorRole !== 'admin') {
      throw AppError.forbidden('Chi quan tri vien moi sua duoc kho cau hoi chung');
    }
    if (scope !== 'global' && question.createdBy && question.createdBy !== actorId) {
      throw AppError.forbidden('Chi sua duoc cau hoi trong kho cua chinh minh');
    }
  };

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
