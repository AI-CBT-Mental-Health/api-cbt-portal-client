/**
 * Tool Orchestrator — Phase 5B.
 *
 * Chạy function-calling loop:
 *   1. Build messages = [system, user(context)].
 *   2. Gọi LLM với tools + tool_choice='auto'.
 *   3. Nếu response có tool_calls → execute từng tool (validate args + DB
 *      conflict check qua handlers), append tool result messages, lặp lại.
 *   4. Nếu response KHÔNG có tool_calls → LLM đã quyết định xong → parse
 *      final content (JSON `{ rationale, startsAt, durationMin, notes }`).
 *   5. Tối đa 5 rounds. Vượt → throw `OrchestratorTimeoutError`.
 *
 * Output trả về `OrchestratorResult` chứa:
 *   - `session` (nếu create_proposed_session tool đã tạo thành công)
 *   - `rationale`, `startsAt`, `durationMin`, `notes` (từ final content)
 *   - `rounds`, `toolsCalled` (cho audit log)
 *
 * LLM cost được charge qua `callWithSchema` (feature='accept_scheduling').
 *
 * @file modules/connection-requests/application/toolOrchestrator.ts
 */

import { type Db } from '../../../database/db.js';
import { extractToolCalls, type ChatMessage } from '../../ai/domain/llmClient.js';
import { logger } from '../../../core/logger/logger.js';
import { callWithSchema } from '../../ai/application/aiService.js';
import { estimateCostVnd } from '../../ai/domain/llmClient.js';
import { env } from '../../../config/env.js';
import { schedulingPrompt, type SchedulingPromptResult } from '../../ai/domain/prompts.js';
import { SCHEDULING_TOOLS, TOOL_HANDLERS, type ToolName } from './tools/scheduleTools.js';

const MAX_ROUNDS = 5;
const DEFAULT_HORIZON_DAYS = 14;

/**
 * Lỗi khi orchestrator không converge sau MAX_ROUNDS rounds.
 */
export class OrchestratorTimeoutError extends Error {
  public readonly code = 'ORCHESTRATOR_TIMEOUT';
  constructor(message: string) {
    super(message);
    this.name = 'OrchestratorTimeoutError';
  }
}

/**
 * Kết quả orchestrator trả về cho accept route.
 */
export interface OrchestratorResult {
  /** Round cuối cùng của LLM. */
  rounds: number;
  /** Tên tools đã được gọi (theo thứ tự). */
  toolsCalled: string[];
  /** Token ước tính đã dùng. */
  tokensIn: number;
  tokensOut: number;
  /** Cost ước tính VND. */
  costVnd: number;
  /** Session đã tạo qua tool create_proposed_session (null nếu LLM không gọi). */
  session: {
    sessionId: string;
    counselorId: string;
    clientId: string;
    startsAt: string;
    durationMin: number;
  } | null;
  /** Rationale + final slot từ LLM (parse từ final content). */
  rationale: string | null;
  startsAt: string | null;
  durationMin: number | null;
  notes: string | null;
}

export interface OrchestratorInput {
  counselorId: string;
  counselorName: string;
  clientId: string;
  clientName: string;
  proposedAt?: Date | string | null;
  horizonDays?: number;
  durationMin?: number;
  /** Override model (mặc định `env.VILAO_MODEL`). */
  model?: string;
  /** Override max tokens (mặc định 2048 cho safety với tool + final content). */
  maxTokens?: number;
}

/**
 * Parse JSON final content từ LLM — defensive: trim, fallback null nếu lỗi.
 */
function tryParseFinalContent(content: string): SchedulingPromptResult | null {
  // LLM có thể wrap trong ```json ... ``` — strip.
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const raw = fenced?.[1] ?? content;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed as SchedulingPromptResult;
  } catch {
    return null;
  }
}

/**
 * Chạy orchestrator.
 */
export async function runSchedulingOrchestrator(
  db: Db,
  input: OrchestratorInput,
): Promise<OrchestratorResult> {
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS;
  const now = new Date();
  const startDate = new Date(now);
  startDate.setUTCHours(0, 0, 0, 0);
  const endDate = new Date(startDate);
  endDate.setUTCDate(endDate.getUTCDate() + horizonDays);
  const startDateStr = startDate.toISOString().slice(0, 10);
  const endDateStr = endDate.toISOString().slice(0, 10);

  const proposedAtIso =
    input.proposedAt == null
      ? null
      : typeof input.proposedAt === 'string'
        ? input.proposedAt
        : input.proposedAt.toISOString();

  const messages: ChatMessage[] = schedulingPrompt({
    counselorId: input.counselorId,
    counselorName: input.counselorName,
    clientId: input.clientId,
    clientName: input.clientName,
    proposedAt: proposedAtIso,
    horizonDays,
    startDate: startDateStr,
    endDate: endDateStr,
  });

  const toolsCalled: string[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  let session: OrchestratorResult['session'] = null;
  let rounds = 0;
  let finalContent: string | null = null;

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    rounds = round;
    const { raw: response } = await callWithSchema(
      messages,
      { feature: 'accept_scheduling', userId: input.counselorId },
      {
        cacheTtl: 0,
        jsonMode: false,
        tools: SCHEDULING_TOOLS,
        tool_choice: 'auto',
        // KHONG dùng jsonMode ở đây vì kết hợp tool_calls + final content.
        // LLM sẽ output final content là JSON string (parse được ở tryParseFinalContent).
        max_tokens: input.maxTokens ?? 2048,
        temperature: 0.3,
        model: input.model,
      },
    );
    tokensIn += response.usage?.prompt_tokens ?? 0;
    tokensOut += response.usage?.completion_tokens ?? 0;

    const toolCalls = extractToolCalls(response);
    if (toolCalls.length === 0) {
      // LLM đã quyết định xong — lấy final content.
      const content = response.choices?.[0]?.message?.content;
      if (content) finalContent = content;
      break;
    }

    // Append assistant message echo lại tool_calls (provider yêu cầu round-trip).
    // Trong OpenAI format, khi assistant có tool_calls, content có thể null.
    messages.push({
      role: 'assistant',
      content: response.choices?.[0]?.message?.content ?? '',
      tool_calls: toolCalls,
    });

    // Execute từng tool, append tool result.
    for (const call of toolCalls) {
      const toolName = call.function.name;
      toolsCalled.push(toolName);
      let argsObj: unknown;
      try {
        argsObj = JSON.parse(call.function.arguments);
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: toolName,
          content: JSON.stringify({ error: `Invalid JSON args: ${err}` }),
        });
        continue;
      }

      if (!isToolName(toolName)) {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: toolName,
          content: JSON.stringify({ error: `Unknown tool: ${toolName}` }),
        });
        continue;
      }

      try {
        // argsObj is Record<string, unknown> but handlers expect specific shapes.
        // Cast through unknown to keep the dispatch DRY.
        const handler = TOOL_HANDLERS[toolName] as (
          ds: Db,
          a: Record<string, unknown>,
        ) => Promise<unknown>;
        if (!argsObj || typeof argsObj !== 'object' || Array.isArray(argsObj)) {
          throw new Error('Invalid tool arguments');
        }
        const trustedArgs = {
          ...argsObj,
          counselorId: input.counselorId,
          clientId: input.clientId,
          ...(toolName === 'get_counselor_availability'
            ? { startDate: startDateStr, endDate: endDateStr }
            : {}),
        };
        const result = await handler(db, trustedArgs);

        // Lưu session nếu tool create_proposed_session thành công.
        if (toolName === 'create_proposed_session' && result && typeof result === 'object') {
          const r = result as {
            sessionId: string;
            counselorId: string;
            clientId: string;
            startsAt: string;
            durationMin: number;
          };
          if (r.sessionId) {
            session = {
              sessionId: r.sessionId,
              counselorId: r.counselorId,
              clientId: r.clientId,
              startsAt: r.startsAt,
              durationMin: r.durationMin,
            };
          }
        }

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: toolName,
          content: JSON.stringify(result),
        });
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        logger.warn({ toolName, err }, 'Tool execution failed');
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: toolName,
          content: JSON.stringify({ error: err }),
        });
      }
    }
  }

  if (finalContent === null && rounds >= MAX_ROUNDS) {
    // Vượt MAX_ROUNDS mà LLM vẫn chưa dừng — coi như fail.
    throw new OrchestratorTimeoutError(
      `LLM did not converge after ${MAX_ROUNDS} rounds (tools called: ${toolsCalled.join(', ')})`,
    );
  }

  // Parse final content.
  let rationale: string | null = null;
  let startsAt: string | null = null;
  let durationMinResult: number | null = null;
  let notes: string | null = null;
  if (finalContent) {
    const parsed = tryParseFinalContent(finalContent);
    if (parsed) {
      rationale = parsed.rationale ?? null;
      startsAt = parsed.startsAt ?? null;
      durationMinResult = parsed.durationMin ?? null;
      notes = parsed.notes ?? null;
    }
  }

  const costVnd = estimateCostVnd(tokensIn, tokensOut);

  return {
    rounds,
    toolsCalled,
    tokensIn,
    tokensOut,
    costVnd,
    session,
    rationale,
    startsAt,
    durationMin: durationMinResult,
    notes,
  };
}

/**
 * Type guard: kiểm tra tool name có trong TOOL_HANDLERS.
 */
function isToolName(name: string): name is ToolName {
  return Object.prototype.hasOwnProperty.call(TOOL_HANDLERS, name);
}

/**
 * Suppress unused warning khi env không được dùng trực tiếp.
 * Giữ import để cost tracking từ env dễ inject khi test.
 */
void env;
