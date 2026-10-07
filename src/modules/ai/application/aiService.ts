/**
 * AI Service — orchestrates LLM call, validation, cost tracking.
 *
 * Module layer này có thể gọi trực tiếp từ presentation (routes) hoặc
 * từ module khác (e.g. crisis/distress join theming.ts).
 *
 * Quy tắc:
 * - Mọi output LLM đều đi qua Zod schema → nếu fail, fallback giá trị an toàn.
 * - Cost tracking qua `env.AI_MONTHLY_BUDGET_VND`. Vượt → từ chối gọi.
 * - PII redaction đã làm trong `llmClient.ts` — service chỉ pass through.
 */
import { env } from '../../../config/env.js';
import { logger } from '../../../core/logger/logger.js';
import {
  type CallOptions,
  type ChatCompletionResponse,
  chatCompletion,
  estimateCostVnd,
  extractContent,
  tryParseJson,
  VilaoError,
} from '../domain/llmClient.js';
import {
  ChatAnalyzeLlmSchema,
  CrisisLlmSchema,
  MatchingLlmSchema,
  QuizGenLlmSchema,
  SoapNoteLlmSchema,
  ThoughtRecordLlmSchema,
  type ChatAnalyzeValidated,
  type CrisisLlmValidated,
  type MatchingValidated,
  type QuizGenValidated,
  type SoapNoteValidated,
  type ThoughtRecordValidated,
} from '../domain/validators.js';
import {
  chatAnalyzePrompt,
  crisisPrompt,
  matchingPrompt,
  quizGenPrompt,
  soapNotePrompt,
  thoughtRecordPrompt,
  type ChatAnalyzeInput,
  type ChatAnalyzeResult,
  type CrisisLlmResult,
  type CrisisPromptInput,
  type MatchingInput,
  type MatchingResult,
  type QuizGenInput,
  type QuizGenResult,
  type SoapNoteInput,
  type SoapNoteResult,
  type ThoughtRecordInput,
  type ThoughtRecordResult,
} from '../domain/prompts.js';

// ─── Cost tracking (in-memory counter) ────────────────────────────

interface CostTracker {
  monthKey: string;
  vndSpent: number;
  callCount: number;
}

const COST_STATE: CostTracker = {
  monthKey: monthKey(new Date()),
  vndSpent: 0,
  callCount: 0,
};

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Trả về cost hiện tại trong tháng (VND). */
export function getCurrentMonthCostVnd(): number {
  resetIfNewMonth();
  return COST_STATE.vndSpent;
}

export function getCallCount(): number {
  resetIfNewMonth();
  return COST_STATE.callCount;
}

function resetIfNewMonth(): void {
  const k = monthKey(new Date());
  if (k !== COST_STATE.monthKey) {
    COST_STATE.monthKey = k;
    COST_STATE.vndSpent = 0;
    COST_STATE.callCount = 0;
  }
}

/** Trừ tiền nếu vượt budget. Throw AppError RATE_LIMITED tương tự rate limit. */
function chargeOrThrow(estimatedVnd: number): void {
  resetIfNewMonth();
  const budget = env.AI_MONTHLY_BUDGET_VND;
  if (budget > 0 && COST_STATE.vndSpent + estimatedVnd > budget) {
    throw new BudgetExceededError(
      `AI monthly budget exceeded (${COST_STATE.vndSpent}+${estimatedVnd} > ${budget} VND)`,
    );
  }
  COST_STATE.vndSpent += estimatedVnd;
  COST_STATE.callCount += 1;
}

export class BudgetExceededError extends Error {
  public readonly code = 'AI_BUDGET_EXCEEDED';
  constructor(message: string) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

// ─── Generic call wrapper ─────────────────────────────────────────

interface CallMeta {
  feature: string;
  userId?: string;
}

/**
 * Schema tối thiểu cần có `safeParse`. Zod schema đều có sẵn nhưng giữ
 * interface này để service không phụ thuộc trực tiếp vào Zod.
 */
interface SchemaLike<T> {
  safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } };
}

/**
 * Low-level wrapper: gọi LLM, validate JSON, charge cost, log audit metadata.
 * Trả về raw response + parsed JSON (validated) nếu schema là valid Zod schema.
 */
import * as fs from 'node:fs';

const DEBUG_LOG_PATH = 'C:/Users/ACER/AppData/Local/Temp/cbt-ai-debug.log';
function debugLog(line) {
  try {
    fs.appendFileSync(DEBUG_LOG_PATH, line + '\n');
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[DEBUG_LOG_FAIL]', e?.message);
  }
}

async function callWithSchema<T>(
  messages: ReturnType<typeof crisisPrompt>,
  meta: CallMeta,
  options: CallOptions & {
    schema?: SchemaLike<T>;
    jsonMode?: boolean;
  } = {},
): Promise<{ raw: ChatCompletionResponse; parsed: T | null }> {
  debugLog(`[${new Date().toISOString()}] callWithSchema feature=${meta.feature}`);
  const res = await chatCompletion(messages, {
    jsonMode: options.jsonMode ?? true,
    temperature: options.temperature ?? 0.3,
    timeoutMs: options.timeoutMs,
    maxRetries: options.maxRetries,
  });

  const cost = estimateCostVnd(
    res.usage?.prompt_tokens ?? 0,
    res.usage?.completion_tokens ?? 0,
  );
  chargeOrThrow(cost);

  // Audit log — chỉ metadata, KHÔNG raw text.
  logger.info(
    {
      feature: meta.feature,
      userId: meta.userId,
      model: res.model,
      tokensIn: res.usage?.prompt_tokens,
      tokensOut: res.usage?.completion_tokens,
      costVnd: Math.round(cost),
      monthVnd: COST_STATE.vndSpent,
    },
    'AI call completed',
  );

  let parsed: T | null = null;
  if (options.schema) {
    const content = extractContent(res);
    const json = tryParseJson<unknown>(content);
    // Debug: always log LLM output to file
    debugLog(`[${new Date().toISOString()}] ${meta.feature}`);
    debugLog(`  RAW: ${(content || '').slice(0, 1000)}`);
    debugLog(`  JSON: ${JSON.stringify(json)?.slice(0, 1000) || 'null'}`);
    if (json !== null) {
      const _r = options.schema.safeParse(json);
      if (!_r.success) {
        debugLog(`  ZOD_FAIL: ${JSON.stringify(_r.error.issues)?.slice(0, 1500)}`);
      }
    } else {
      debugLog('  JSON_PARSE_FAIL');
    }
    if (json !== null) {
      const result = options.schema.safeParse(json);
      if (result.success) {
        parsed = result.data;
      } else {
        logger.warn(
          {
            feature: meta.feature,
            issues: result.error.issues.map((issue: { message: string }) => issue.message),
          },
          'AI output failed schema validation',
        );
      }
    }
  }

  return { raw: res, parsed };
}

// ─── Public API ───────────────────────────────────────────────────

export interface ServiceInput {
  userId?: string;
}

/**
 * Phân loại crisis. P0 — chạy thật ở production, BE audit + Alert pipeline.
 *
 * Trả về kết quả từ LLM. Caller (crisis route) vẫn chạy keyword detector
 * song song để defense-in-depth.
 */
export async function detectCrisisLlm(
  input: CrisisPromptInput,
  meta: ServiceInput = {},
): Promise<CrisisLlmValidated | null> {
  try {
    const { parsed } = await callWithSchema(crisisPrompt(input), {
      feature: 'crisis_detect',
      userId: meta.userId,
    }, { schema: CrisisLlmSchema });
    return parsed;
  } catch (error) {
    if (error instanceof BudgetExceededError) throw error;
    logger.error({ err: error, feature: 'crisis_detect' }, 'AI crisis detection failed');
    return null;
  }
}

export async function analyzeChat(
  input: ChatAnalyzeInput,
  meta: ServiceInput = {},
): Promise<ChatAnalyzeValidated | null> {
  try {
    const { parsed } = await callWithSchema(chatAnalyzePrompt(input), {
      feature: 'chat_analyze',
      userId: meta.userId,
    }, { schema: ChatAnalyzeLlmSchema });
    return parsed;
  } catch (error) {
    if (error instanceof BudgetExceededError) throw error;
    logger.error({ err: error, feature: 'chat_analyze' }, 'AI chat analyze failed');
    return null;
  }
}

export async function coachThoughtRecord(
  input: ThoughtRecordInput,
  meta: ServiceInput = {},
): Promise<ThoughtRecordValidated | null> {
  try {
    const { parsed } = await callWithSchema(thoughtRecordPrompt(input), {
      feature: 'thought_record',
      userId: meta.userId,
    }, { schema: ThoughtRecordLlmSchema });
    return parsed;
  } catch (error) {
    if (error instanceof BudgetExceededError) throw error;
    logger.error({ err: error, feature: 'thought_record' }, 'AI thought record failed');
    return null;
  }
}

export async function suggestMatching(
  input: MatchingInput,
  meta: ServiceInput = {},
): Promise<MatchingValidated | null> {
  try {
    const { parsed } = await callWithSchema(matchingPrompt(input), {
      feature: 'matching',
      userId: meta.userId,
    }, { schema: MatchingLlmSchema });
    return parsed;
  } catch (error) {
    if (error instanceof BudgetExceededError) throw error;
    logger.error({ err: error, feature: 'matching' }, 'AI matching failed');
    return null;
  }
}

export async function draftSoapNote(
  input: SoapNoteInput,
  meta: ServiceInput = {},
): Promise<SoapNoteValidated | null> {
  try {
    const { parsed } = await callWithSchema(soapNotePrompt(input), {
      feature: 'soap_note',
      userId: meta.userId,
    }, { schema: SoapNoteLlmSchema });
    return parsed;
  } catch (error) {
    if (error instanceof BudgetExceededError) throw error;
    logger.error({ err: error, feature: 'soap_note' }, 'AI SOAP note failed');
    return null;
  }
}

export async function generateQuiz(
  input: QuizGenInput,
  meta: ServiceInput = {},
): Promise<QuizGenValidated | null> {
  try {
    const { parsed } = await callWithSchema(quizGenPrompt(input), {
      feature: 'quiz_gen',
      userId: meta.userId,
    }, { schema: QuizGenLlmSchema });
    return parsed;
  } catch (error) {
    if (error instanceof BudgetExceededError) throw error;
    logger.error({ err: error, feature: 'quiz_gen' }, 'AI quiz gen failed');
    return null;
  }
}

// ─── Re-exports for back-compat with prompt types ──────────────────

export type {
  CrisisLlmResult,
  ChatAnalyzeResult,
  ThoughtRecordResult,
  MatchingResult,
  SoapNoteResult,
  QuizGenResult,
};
export { VilaoError };