/**
 * Crisis module — hotline lookup, safety plan CRUD, crisis detection.
 *
 * Biên lãnh sự:
 * - `GET  /crisis/hotlines` public, dùng để hiển thị đường dây khẩn cấp.
 * - `POST /crisis/detect` quét text, trả về escalation plan + hotline.
 * - Safety plan chỉ đọc/ghi qua `requireAuth`; bệnh nhân tự viết được
 *   (Safety Plan là công cụ *bản tự viết*, không phải bác sĩ ghi hộ).
 *
 * Route giữ đúng hợp đồng HTTP cũ; query + business rule đã tách sang
 * `CrisisService` (Pha 3 — TypeORM → Drizzle).
 */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { logger } from '../../../core/logger/logger.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { type Db } from '../../../database/db.js';
import { CrisisService } from '../application/CrisisService.js';
import { CRISIS_RESPONSE_NOTE } from '../../../config/constants.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');

const detectSchema = z.object({
  text: z.string().min(1).max(10_000),
  location: z.string().max(255).optional(),
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
});

const savePlanSchema = z.object({
  clientId: z.string().min(1).max(64),
  warningSigns: z.array(z.string().max(500)).default([]),
  internalCoping: z.array(z.string().max(500)).default([]),
  socialDistractions: z.array(z.string().max(500)).default([]),
  supportContacts: z.array(z.string().max(500)).default([]),
  professionalContacts: z.array(z.string().max(500)).default([]),
  lethalMeans: z.array(z.string().max(500)).default([]),
  reasonsToLive: z.array(z.string().max(500)).default([]),
  location: z.string().max(500).default(''),
  emergencyContact: z.string().max(100).default(''),
});

const updatePlanSchema = savePlanSchema.partial().omit({ clientId: true });

export function createCrisisRouter(db: Db): Router {
  const router = Router();
  const crisis = new CrisisService(db);
  const audit = new DrizzleAuditService(db);

  /** GET /api/v1/crisis/hotlines — public. */
  router.get(
    '/hotlines',
    asyncHandler(async (req, res) => {
      const type = typeof req.query.type === 'string' ? req.query.type : undefined;
      const region = typeof req.query.region === 'string' ? req.query.region : undefined;
      const hotlines = await crisis.listHotlines({ type, region });
      res.json({ hotlines, note: CRISIS_RESPONSE_NOTE });
    }),
  );

  /** GET /api/v1/crisis/note — cảnh báo "Brief CBT không phù hợp khủng hoảng". */
  router.get('/note', (_req, res) => {
    res.json({ note: CRISIS_RESPONSE_NOTE });
  });

  /**
   * POST /api/v1/crisis/detect — quét nội dung bất kỳ (chat, intake, ghi chú).
   * Severity `high`/`medium` sẽ tạo Alert để counselor/supervisor xử lý ngay.
   */
  router.post(
    '/detect',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: detectSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof detectSchema>;

      const result = await crisis.detect(body.text, {
        actorId: req.user?.id ?? null,
        actorRole: req.user?.role,
        location: body.location,
        phq9Score: body.phq9Score,
      });

      if (result.alertId) {
        logger.warn(
          { severity: result.severity, actorId: req.user?.id },
          'Crisis detected in user content',
        );

        // Audit chỉ lưu mức độ, KHÔNG lưu nguyên văn bản bệnh nhân nhập.
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'crisis-detected',
          entity: 'crisis_detection',
          entityId: body.text.slice(0, 32),
          metadata: {
            severity: result.severity,
            hardBlock: result.hardBlock,
            termCount: result.flaggedTerms.length,
          },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
      }

      res.json(result);
    }),
  );

  /** GET /api/v1/crisis/safety-plan/:clientId — plan active của client. */
  router.get(
    '/safety-plan/:clientId',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const { plan, validation } = await crisis.getActivePlan(req.params.clientId as string);
      res.json({ plan, validation });
    }),
  );

  /** POST /api/v1/crisis/safety-plan — tạo plan mới (bệnh nhân tự viết). */
  router.post(
    '/safety-plan',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: savePlanSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof savePlanSchema>;

      const { plan, validation, completionPercent } = await crisis.createPlan(body, {
        clientId: body.clientId,
        actorId: req.user?.id ?? null,
        actorRole: req.user?.role,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'safety_plan',
        entityId: plan.id,
        metadata: { completionPercent, valid: validation.valid },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json({ plan, validation, completionPercent });
    }),
  );

  /** PUT /api/v1/crisis/safety-plan/:id — chỉnh sửa plan đã có. */
  router.put(
    '/safety-plan/:id',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: updatePlanSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof updatePlanSchema>;

      const { plan, validation, completionPercent } = await crisis.updatePlan(id, body);

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'safety_plan',
        entityId: id,
        metadata: { completionPercent, valid: validation.valid },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json({ plan, validation, completionPercent });
    }),
  );

  return router;
}