import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../../../database/db.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { AssistantService } from '../application/assistantService.js';
import { ScheduleDraftService } from '../application/scheduleDraftService.js';

const inputSchema = z
  .object({
    capability: z.enum([
      'overview',
      'progress',
      'intake',
      'lesson',
      'course',
      'worksheet',
      'feedback',
      'soap',
      'article',
      'content',
      'operations',
      'safety',
      'conversation',
    ]),
    clientId: z.string().min(1).max(64).optional(),
    resourceId: z.string().min(1).max(128).optional(),
    sessionNumber: z.coerce.number().int().min(1).max(100).optional(),
    question: z.string().max(5000).optional(),
    sharedText: z.string().max(20000).optional(),
  })
  .superRefine((value, ctx) => {
    if (['worksheet', 'feedback'].includes(value.capability) && !value.resourceId)
      ctx.addIssue({
        code: 'custom',
        path: ['resourceId'],
        message: 'exercise resource is required',
      });
    if (['article', 'course'].includes(value.capability) && !value.resourceId)
      ctx.addIssue({ code: 'custom', path: ['resourceId'], message: 'resourceId is required' });
    if (value.capability === 'lesson' && (!value.resourceId || !value.sessionNumber))
      ctx.addIssue({
        code: 'custom',
        path: ['resourceId'],
        message: 'lesson resource is required',
      });
  });
export function createAssistantRouter(db: Db): Router {
  const router = Router();
  router.post(
    '/assist',
    requireAuth,
    clinicalLimiter,
    validate({ body: inputSchema }),
    asyncHandler(async (req, res) => {
      const result = await new AssistantService(db).run(
        { id: req.user!.id, role: req.user!.role },
        inputSchema.parse(req.body),
      );
      res.json(result);
    }),
  );
  const scheduleInput = z.object({
    clientId: z.string().min(1).max(64),
    request: z.string().trim().min(1).max(5000),
  });
  router.post(
    '/schedule-draft',
    requireAuth,
    clinicalLimiter,
    validate({ body: scheduleInput }),
    asyncHandler(async (req, res) => {
      const input = scheduleInput.parse(req.body);
      const draft = await new ScheduleDraftService(db).generate(
        req.user!,
        input.clientId,
        input.request,
      );
      res.json({ draft });
    }),
  );
  return router;
}
