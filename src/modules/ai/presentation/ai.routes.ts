/**
 * AI Module — HTTP routes.
 *
 * Mount tại `/api/v1/ai`. Mọi endpoint đều yêu cầu auth + clinical rate limit
 * (đồng nhất với module khác chạm vào dữ liệu lâm sàng).
 *
 * Quy tắc:
 * - Audit metadata chỉ (model, tokens, cost) — KHÔNG raw text.
 * - Lỗi AI → trả fallback an toàn (null), route vẫn 200.
 * - Vượt budget → 429.
 */
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { logger } from '../../../core/logger/logger.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import {
  analyzeChat,
  coachThoughtRecord,
  detectCrisisLlm,
  draftSoapNote,
  suggestMatching,
  BudgetExceededError,
} from '../application/aiService.js';

import { readAiUsageSummary } from '../application/aiUsageLedger.js';
import { vilaoManagementClient } from '../infrastructure/vilaoManagementClient.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const STAFF_ONLY = roleGuard('therapist', 'supervisor', 'admin');
const AI_MANAGEMENT_STAFF = roleGuard('supervisor', 'admin');

function sanitizeManagementKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeManagementKeys);
  if (typeof value === 'string') return value.replace(/\b(?:pat|sk)-[\w.…-]+/gi, '[redacted]');
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => {
      const normalizedKey = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
      if (['key', 'rawkey', 'tokenprefix', 'authorization', 'authorizationheader'].includes(normalizedKey)
        || /secret|password|apikey/.test(normalizedKey)
        || (normalizedKey.endsWith('token') && !['pagetoken', 'nextpagetoken'].includes(normalizedKey))) {
        return [key, '[redacted]'];
      }
      return [key, sanitizeManagementKeys(entry)];
    }),
  );
}

// ─── Schemas ──────────────────────────────────────────────────────

const crisisDetectSchema = z.object({
  text: z.string().min(1).max(10_000),
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
});

const chatAnalyzeSchema = z.object({
  text: z.string().min(1).max(5_000),
  conversationHistory: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(5_000),
      }),
    )
    .max(20)
    .optional(),
});

const thoughtRecordSchema = z.object({
  automaticThoughts: z.string().min(1).max(2_000),
  emotions: z.array(z.string().max(80)).max(10).optional(),
  situation: z.string().max(2_000).optional(),
});

const matchingSchema = z.object({
  intakeText: z.string().min(1).max(5_000),
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
  ageGroup: z.string().max(40).optional(),
  crisisFlag: z.boolean().optional(),
});

const soapNoteSchema = z.object({
  transcript: z.string().min(1).max(20_000),
  agenda: z.array(z.string().max(500)).max(20).optional(),
  clientHistory: z.string().max(5_000).optional(),
});



// ─── Helpers ──────────────────────────────────────────────────────

/**
 * Map lỗi AI service sang AppError phù hợp. Caller không cần try/catch
 * cho từng case.
 */
function rethrowIfBudget(err: unknown): void {
  if (err instanceof BudgetExceededError) {
    throw new AppError(ERROR_CODES.RATE_LIMITED, err.message);
  }
}

// ─── Router ───────────────────────────────────────────────────────

export function createAiRouter(): Router {
  const router = Router();

  /** GET /ai/status — quota & cost (chỉ staff). */
  router.get(
    '/status',
    requireAuth,
    STAFF_ONLY,
    asyncHandler(async (_req, res) => {
      res.json(await readAiUsageSummary());
    }),
  );

  /** GET /ai/management/balance — ViLao account balance (admin/supervisor). */
  router.get(
    '/management/balance',
    requireAuth,
    AI_MANAGEMENT_STAFF,
    asyncHandler(async (_req, res) => {
      res.json(sanitizeManagementKeys(await vilaoManagementClient.getBalance()));
    }),
  );

  /** GET /ai/management/models — marketplace models (admin/supervisor). */
  router.get(
    '/management/models',
    requireAuth,
    AI_MANAGEMENT_STAFF,
    asyncHandler(async (_req, res) => {
      res.json(sanitizeManagementKeys(await vilaoManagementClient.getModels()));
    }),
  );

  /** GET /ai/management/keys — consumer key metadata (admin/supervisor). */
  router.get(
    '/management/keys',
    requireAuth,
    AI_MANAGEMENT_STAFF,
    asyncHandler(async (_req, res) => {
      const keys = await vilaoManagementClient.getKeys();
      res.json(sanitizeManagementKeys(keys));
    }),
  );

  /** GET /ai/management/usage — usage history (admin/supervisor). */
  router.get(
    '/management/usage',
    requireAuth,
    AI_MANAGEMENT_STAFF,
    asyncHandler(async (req, res) => {
      const query = z
        .object({
          page: z.coerce.number().int().positive().max(10_000).optional(),
          page_size: z.coerce.number().int().positive().max(100).optional(),
          days: z.coerce.number().int().positive().max(365).optional(),
          page_token: z.string().max(500).optional(),
        })
        .parse(req.query);
      res.json(sanitizeManagementKeys(await vilaoManagementClient.getUsage(query)));
    }),
  );

  router.get(
    '/management/transactions',
    requireAuth,
    AI_MANAGEMENT_STAFF,
    asyncHandler(async (req, res) => {
      const query = z.object({
        page: z.coerce.number().int().positive().max(10_000).optional(),
        page_size: z.coerce.number().int().positive().max(100).optional(),
        status: z.enum(['pending', 'paid', 'expired', 'failed', 'need_review', 'refunded']).optional(),
      }).parse(req.query);
      res.json(sanitizeManagementKeys(await vilaoManagementClient.getTransactions(query)));
    }),
  );

  router.post('/management/topup', requireAuth, AI_MANAGEMENT_STAFF, clinicalLimiter,
    asyncHandler(async (req, res) => {
      const { amount } = z.object({ amount: z.number().int().min(10_000).max(100_000_000) }).parse(req.body);
      res.status(201).json(sanitizeManagementKeys(await vilaoManagementClient.createTopup(amount)));
    }),
  );
  router.get('/management/topup/:id', requireAuth, AI_MANAGEMENT_STAFF,
    asyncHandler(async (req, res) => {
      const id = z.string().min(1).max(200).parse(req.params.id);
      res.json(sanitizeManagementKeys(await vilaoManagementClient.getTopup(id)));
    }),
  );
  router.get('/management/keys/:id/subscriptions', requireAuth, AI_MANAGEMENT_STAFF,
    asyncHandler(async (req, res) => {
      const id = z.string().min(1).max(200).parse(req.params.id);
      res.json(sanitizeManagementKeys(await vilaoManagementClient.getSubscriptions(id)));
    }),
  );
  router.post('/management/keys/:id/subscriptions', requireAuth, AI_MANAGEMENT_STAFF, clinicalLimiter,
    asyncHandler(async (req, res) => {
      const id = z.string().min(1).max(200).parse(req.params.id);
      const body = z.object({ provider_id: z.string().min(1).max(200), model_id: z.string().min(1).max(200), alias: z.string().trim().min(1).max(200) }).parse(req.body);
      await vilaoManagementClient.subscribe(id, body);
      res.json({ success: true });
    }),
  );
  router.delete('/management/keys/:id/subscriptions/:subscriptionId', requireAuth, AI_MANAGEMENT_STAFF, clinicalLimiter,
    asyncHandler(async (req, res) => {
      const { id, subscriptionId } = z.object({ id: z.string().min(1).max(200), subscriptionId: z.string().min(1).max(200) }).parse(req.params);
      await vilaoManagementClient.unsubscribe(id, subscriptionId);
      res.json({ success: true });
    }),
  );

  /** POST /ai/crisis/detect — semantic crisis classification. */
  router.post(
    '/crisis/detect',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: crisisDetectSchema }),
    asyncHandler(async (req, res) => {
      try {
        const body = req.body as z.infer<typeof crisisDetectSchema>;
        const result = await detectCrisisLlm(
          { text: body.text, context: { phq9Score: body.phq9Score } },
          { userId: req.user?.id },
        );
        res.json({ result });
      } catch (err) {
        rethrowIfBudget(err);
        logger.warn({ err }, 'crisis LLM route failed');
        res.json({ result: null, fallback: 'keyword-only' });
      }
    }),
  );

  /** POST /ai/chat/analyze — sentiment + distortions + empathic reply. */
  router.post(
    '/chat/analyze',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: chatAnalyzeSchema }),
    asyncHandler(async (req, res) => {
      try {
        const body = req.body as z.infer<typeof chatAnalyzeSchema>;
        const result = await analyzeChat(
          { text: body.text, conversationHistory: body.conversationHistory },
          { userId: req.user?.id },
        );
        res.json({ result });
      } catch (err) {
        rethrowIfBudget(err);
        logger.warn({ err }, 'chat analyze LLM route failed');
        res.json({ result: null });
      }
    }),
  );

  /** POST /ai/thought-records/coach — distortion + balanced thought. */
  router.post(
    '/thought-records/coach',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: thoughtRecordSchema }),
    asyncHandler(async (req, res) => {
      try {
        const body = req.body as z.infer<typeof thoughtRecordSchema>;
        const result = await coachThoughtRecord(
          {
            automaticThoughts: body.automaticThoughts,
            emotions: body.emotions,
            situation: body.situation,
          },
          { userId: req.user?.id },
        );
        res.json({ result });
      } catch (err) {
        rethrowIfBudget(err);
        logger.warn({ err }, 'thought record LLM route failed');
        res.json({ result: null });
      }
    }),
  );

  /** POST /ai/matching/suggest — specialty/population/rationale từ intake. */
  router.post(
    '/matching/suggest',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: matchingSchema }),
    asyncHandler(async (req, res) => {
      try {
        const body = req.body as z.infer<typeof matchingSchema>;
        const result = await suggestMatching(
          {
            intakeText: body.intakeText,
            phq9Score: body.phq9Score,
            ageGroup: body.ageGroup,
            crisisFlag: body.crisisFlag,
          },
          { userId: req.user?.id },
        );
        res.json({ result });
      } catch (err) {
        rethrowIfBudget(err);
        logger.warn({ err }, 'matching LLM route failed');
        res.json({ result: null });
      }
    }),
  );

  /** POST /ai/soap-note/draft — counselor-only draft SOAP note. */
  router.post(
    '/soap-note/draft',
    requireAuth,
    STAFF_ONLY,
    clinicalLimiter,
    validate({ body: soapNoteSchema }),
    asyncHandler(async (req, res) => {
      try {
        const body = req.body as z.infer<typeof soapNoteSchema>;
        const result = await draftSoapNote(
          {
            transcript: body.transcript,
            agenda: body.agenda,
            clientHistory: body.clientHistory,
          },
          { userId: req.user?.id },
        );
        res.json({ result });
      } catch (err) {
        rethrowIfBudget(err);
        logger.warn({ err }, 'SOAP note LLM route failed');
        res.json({ result: null });
      }
    }),
  );



  return router;
}
