import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../../../database/db.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { SoapDraftService } from '../application/soapDraftService.js';
import { SoapNoteLlmSchema } from '../domain/validators.js';

const generateSchema = z
  .object({ sessionId: z.string().min(1).max(64), transcript: z.string().min(1).max(20000) })
  .strict();
const revisionSchema = z
  .object({ version: z.number().int().positive(), content: SoapNoteLlmSchema })
  .strict();

export function createSoapDraftRouter(db: Db): Router {
  const router = Router();
  router.use(requireAuth, roleGuard('therapist'), clinicalLimiter);
  const service = new SoapDraftService(db);
  router.get(
    '/soap-drafts',
    validate({ query: z.object({ sessionId: z.string().min(1).max(64) }) }),
    asyncHandler(async (req, res) => {
      const sessionId = z.string().min(1).max(64).parse(req.query.sessionId);
      res.json({ drafts: await service.list(req.user!, sessionId) });
    }),
  );
  router.post(
    '/soap-drafts',
    validate({ body: generateSchema }),
    asyncHandler(async (req, res) => {
      const body = generateSchema.parse(req.body);
      res
        .status(201)
        .json({ draft: await service.generate(req.user!, body.sessionId, body.transcript) });
    }),
  );
  router.get(
    '/soap-drafts/:id/history',
    asyncHandler(async (req, res) => {
      res.json({ versions: await service.history(req.user!, String(req.params.id)) });
    }),
  );
  for (const action of ['save', 'approve'] as const) {
    router.post(
      `/soap-drafts/:id/${action}`,
      validate({ body: revisionSchema }),
      asyncHandler(async (req, res) => {
        const body = revisionSchema.parse(req.body);
        res.json({
          draft: await service.revise(
            req.user!,
            String(req.params.id),
            body.version,
            body.content,
            action === 'approve',
          ),
        });
      }),
    );
  }
  return router;
}
