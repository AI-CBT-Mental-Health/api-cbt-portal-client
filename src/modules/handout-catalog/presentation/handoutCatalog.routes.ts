/**
 * Handout catalog API — counselor CRUD schema (form worksheet).
 *
 * Theo yeu cau "bai tap phai do bac si tao, khong duoc hardcode", moi
 * counselor tu tao/sua/xoa handout schema cho caseload cua minh. Admin co
 * the sua/xoa global template, counselor khong the xoa global.
 *
 * Phan biet voi `/api/v1/exercises` (assignment ca nhan) va `/api/v1/handouts`
 * (public list). Endpoint o day la CRUD catalog.
 *
 * Mount path: `/api/v1/handout-catalog`
 *
 * Endpoint:
 *  - GET    /                  — list (global + own personal). Auth required.
 *  - GET    /:id               — chi tiet 1 handout (kiem tra quyen).
 *  - POST   /                  — counselor tao personal.
 *  - PUT    /:id               — counselor sua (owner) hoac admin (global).
 *  - DELETE /:id               — counselor xoa personal (soft-delete) cua minh.
 */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import type { Db } from '../../../database/db.js';
import { HandoutCatalogService } from '../application/HandoutCatalogService.js';

const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');
const ADMIN_ONLY = roleGuard('admin');

const fieldSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(500),
  type: z.enum(['text', 'textarea', 'number', 'select', 'radio', 'checkbox', 'multiselect']),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  placeholder: z.string().max(500).optional(),
  min: z.number().int().optional(),
  max: z.number().int().optional(),
});

const createSchema = z
  .object({
    title: z.string().min(1).max(500),
    category: z.string().max(100).default('general'),
    duration: z.string().max(100).nullable().optional(),
    source: z.string().max(500).nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    fields: z.array(fieldSchema).max(100).optional(),
    layout: z.object({
      type: z.literal('table'),
      columns: z.array(z.object({ id: z.string().min(1).max(100), label: z.string().min(1).max(500) })).min(1).max(20),
      rows: z.array(z.object({ id: z.string().min(1).max(100), label: z.string().min(1).max(500) })).max(100).optional(),
    }).optional(),
  })
  .strict();

const updateSchema = z
  .object({
    title: z.string().min(1).max(500).optional(),
    category: z.string().max(100).optional(),
    duration: z.string().max(100).nullable().optional(),
    source: z.string().max(500).nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    fields: z.array(fieldSchema).max(100).optional(),
    layout: z.object({
      type: z.literal('table'),
      columns: z.array(z.object({ id: z.string().min(1).max(100), label: z.string().min(1).max(500) })).min(1).max(20),
      rows: z.array(z.object({ id: z.string().min(1).max(100), label: z.string().min(1).max(500) })).max(100).optional(),
    }).optional(),
  })
  .strict();

/**
 * Map entity -> DTO cho client.
 *
 * Them `canEdit: boolean` de FE an/hien nut sua/xoa theo quyen ma khong phai
 * goi them endpoint rieng de kiem tra role.
 *
 * ## Pha 2 — `createdAt`/`updatedAt` đổi từ `Date` sang chuỗi ISO
 *
 * TypeORM `@CreateDateColumn` trả `Date`; Drizzle cột `datetime2({ mode:
 * 'string' })` trả chuỗi ISO. Khi `res.json()` serialize, cả hai đều ra
 * **chuỗi ISO** giống hệt nên không đổi hành vi nhìn từ client — chỉ khác
 * ở kiểu TypeScript nội bộ.
 */
function toDto(
  h: {
    id: string;
    title: string;
    category: string;
    duration: string | null;
    source: string | null;
    description: string | null;
    fields: unknown[] | null;
    fileUrl: string | null;
    fileName: string | null;
    fileSize: number | null;
    fileMime: string | null;
    scope: 'global' | 'personal';
    createdById: string | null;
    version: number;
    createdAt: string;
    updatedAt: string;
  },
  actorId: string,
  actorRole: 'client' | 'therapist' | 'supervisor' | 'admin',
) {
  const canEdit = actorRole === 'admin' || (h.scope === 'personal' && h.createdById === actorId);
  return {
    id: h.id,
    title: h.title,
    category: h.category,
    duration: h.duration,
    source: h.source,
    description: h.description,
    fields: h.fields,
    layout: h.layout,
    fileUrl: h.fileUrl,
    fileName: h.fileName,
    fileSize: h.fileSize,
    fileMime: h.fileMime,
    scope: h.scope,
    createdById: h.createdById,
    version: h.version,
    createdAt: h.createdAt,
    updatedAt: h.updatedAt,
    canEdit,
  };
}

export function createHandoutCatalogRouter(db: Db): Router {
  const router = Router();
  const service = new HandoutCatalogService(db);
  // Pha 2: dùng `DrizzleAuditService` (contract `AuditRecorder`) thay vì
  // `AuditService` (TypeORM) — để module đã migrate không còn import typeorm,
  // kể cả chỉ để ghi 1 dòng audit log.
  const audit = new DrizzleAuditService(db);

  /** GET /api/v1/handout-catalog — list global + own personal. */
  router.get(
    '/',
    requireAuth,
    COUNSELOR_UP,
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;
      const actorRole = req.user!.role;
      const rows = await service.listForCounselor(actorId);
      res.json({
        handouts: rows.map((h) => toDto(h, actorId, actorRole)),
      });
    }),
  );

  /** GET /api/v1/handout-catalog/:id — chi tiet. */
  router.get(
    '/:id',
    requireAuth,
    COUNSELOR_UP,
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;
      const actorRole = req.user!.role;
      const id = req.params.id as string;
      const handout = await service.getByIdForCounselor(id, actorId);
      res.json({ handout: toDto(handout, actorId, actorRole) });
    }),
  );

  /** POST /api/v1/handout-catalog — counselor tao personal. */
  router.post(
    '/',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;
      const actorRole = req.user!.role;
      const body = req.body as z.infer<typeof createSchema>;
      const created = await service.createPersonal(actorId, body);
      await audit.record({
        actorId,
        action: 'create',
        entity: 'handout_definition',
        entityId: created.id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.status(201).json({
        // `actorRole` thay vì hardcode 'therapist' — trước đây admin tạo
        // handout sẽ nhận `canEdit: false` dù có quyền (lệch với `getById`
        // và `update` vốn đã truyền `req.user.role`).
        handout: toDto(created, actorId, actorRole),
      });
    }),
  );

  /** PUT /api/v1/handout-catalog/:id — counselor sua (owner) hoac admin (global). */
  router.put(
    '/:id',
    requireAuth,
    // Cho counselor+admin vao; service tu chan neu counselor sua global.
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: updateSchema }),
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;
      const actorRole = req.user!.role;
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof updateSchema>;
      const updated = await service.updateForCounselor(id, actorId, body, actorRole);
      await audit.record({
        actorId,
        action: 'update',
        entity: 'handout_definition',
        entityId: updated.id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.json({ handout: toDto(updated, actorId, actorRole) });
    }),
  );

  /** DELETE /api/v1/handout-catalog/:id — counselor xoa personal (soft-delete) cua minh. */
  router.delete(
    '/:id',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;
      const actorRole = req.user!.role;
      const id = req.params.id as string;
      if (!id) throw AppError.validation({ id }, 'Thiếu mã bài tập');
      await service.softDeleteForCounselor(id, actorId, actorRole);
      await audit.record({
        actorId,
        action: 'archive',
        entity: 'handout_definition',
        entityId: id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.status(204).send();
    }),
  );

  return router;
}

// Re-export cho test.
export { ADMIN_ONLY };
