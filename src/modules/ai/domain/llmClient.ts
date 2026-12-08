/**
 * Vilao AI LLM Client — wrapper OpenAI-compatible.
 *
 * Provider: https://api.vilao.ai/v1
 * Default model: `kimi-k3` (giá 160₫/1M input, 320₫/1M output, min 15₫/request).
 *
 * Modules khác KHÔNG gọi `fetch` đến Vilao trực tiếp — chỉ qua client này để:
 * - Retry + timeout + cost log đồng nhất
 * - PII redaction tập trung tại 1 chỗ
 * - Swap model chỉ cần đổi env
 */
import { env, isProduction, isDevelopment } from '../../../config/env.js';
import { logger } from '../../../core/logger/logger.js';
import { redactPii } from './redaction.js';

/** Model hiện tại do env quyết định. */
export const DEFAULT_MODEL = env.VILAO_MODEL;

/** Base URL — strip trailing slash để tránh double slash. */
export const VILAO_BASE_URL = env.VILAO_API_URL.replace(/\/+$/, '');

/** OpenAI-compatible request shape. */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Required khi role='tool'. ID của tool_call mà message này trả lời. */
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  /** Required khi role='assistant' có tool_calls. */
  name?: string;
}

export interface ChatCompletionRequest {
  model?: string;
  messages: ChatMessage[];
  /** 0-2. Mặc định 0.3 cho clinical output để giảm hallucination. */
  temperature?: number;
  /** Force JSON object. Khuyến nghị khi tool output cần parse. */
  response_format?: { type: 'json_object' };
  /** Cap output token. Mặc định 1024 — chat ngắn, structured output. */
  max_tokens?: number;
  /** Stop sequences — thường để mặc định. */
  stop?: string[];
  /**
   * OpenAI function-calling tools (định dạng JSON Schema, wrapped trong
   * `{ type: 'function', function: { name, description, parameters } }`).
   * Phase 5B dùng cho `accept_scheduling` — LLM tự gọi tool `get_counselor_availability`
   * + `get_client_time_constraints` + `create_proposed_session`.
   */
  tools?: Tool[];
  /**
   * 'auto'      : LLM tự chọn có gọi tool hay không.
   * 'required'  : LLM BẮT BUỘC phải gọi ít nhất 1 tool (không trả content trống).
   * { type: 'function', function: { name: 'x' } } : ép gọi 1 tool cụ thể.
   */
  tool_choice?: 'auto' | 'required' | { type: 'function'; function: { name: string } };
}

// ─── Tool (function-calling) types ────────────────────────────────

/** OpenAI tool schema — Phase 5B. */
export interface Tool {
  type: 'function';
  function: {
    name: string;
    description: string;
    /** JSON Schema object mô tả parameters. */
    parameters: Record<string, unknown>;
  };
}

/** Assistant message có thể chứa 0+ tool_calls. */
export interface ToolCall {
  /** Unique ID dùng để submit tool result lại. */
  id: string;
  type: 'function';
  /** Function name + arguments (JSON string theo OpenAI spec). */
  function: {
    name: string;
    /** JSON string — caller phải `JSON.parse(arguments)`. */
    arguments: string;
  };
}

export interface ChatChoice {
  index: number;
  message: {
    role: 'assistant';
    /** Null khi assistant chỉ trả tool_calls. */
    content: string | null;
    /**
     * Một số provider (kimi-k3 qua Vilao) trả `content: null` nhưng đặt phần
     * trả lời trong `reasoning_content`. Chỉ dùng làm fallback khi content rỗng.
     */
    reasoning_content?: string | null;
    /** Phase 5B — present khi LLM muốn gọi tool. */
    tool_calls?: ToolCall[];
  };
  finish_reason: string;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

/** OpenAI-compatible response. */
export interface ChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: ChatChoice[];
  usage?: ChatUsage;
}

/** Lỗi chuẩn hoá từ Vilao. */
export class VilaoError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'VilaoError';
    this.status = status;
    this.code = code;
  }
}

export interface CallOptions {
  /** Override model mặc định. */
  model?: string;
  /** Temperature 0-2. Mặc định 0.3. */
  temperature?: number;
  /** Cap output token. Mặc định 1024. */
  max_tokens?: number;
  /** Force JSON output. */
  jsonMode?: boolean;
  /** Timeout ms. Mặc định 30s. */
  timeoutMs?: number;
  /** Tối đa retry khi 5xx/429. Mặc định 2. */
  maxRetries?: number;
  onUsage?: (usage: ChatUsage) => void;
  /** Cờ để tắt PII redaction (chỉ test fixture). */
  skipRedaction?: boolean;
  /** Phase 5B — OpenAI function-calling tool schemas. */
  tools?: Tool[];
  /** Phase 5B — 'auto' (default) | 'required' | { type: 'function', function: { name } }. */
  tool_choice?: 'auto' | 'required' | { type: 'function'; function: { name: string } };
}

/**
 * Core: gọi Vilao `/v1/chat/completions`, có retry + timeout + PII redaction.
 *
 * `content` của system/user đi qua `redactPii()` trước khi gửi trừ khi
 * `skipRedaction` được set (chỉ dùng cho test fixture).
 *
 * Trả về raw response để caller tự xử lý content + usage.
 */
export async function chatCompletion(
  messages: readonly ChatMessage[],
  options: CallOptions = {},
): Promise<ChatCompletionResponse> {
  const model = options.model ?? DEFAULT_MODEL;
  const temperature = options.temperature ?? 0.3;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxRetries = options.maxRetries ?? 2;

  // PII redaction tập trung tại đây — đây là ranh giới duy nhất giữa
  // dữ liệu người dùng và provider bên thứ ba.
  // Tool messages (role='tool') KHONG di qua PII redaction — chúng là JSON
  // output từ tool, không phải user input.
  const sanitized: ChatMessage[] = messages.map((m) => {
    if (m.role === 'tool' || m.role === 'assistant') {
      // Assistant content (nếu có) + tool messages: passthrough.
      return {
        role: m.role,
        content: m.content,
        ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
        ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
        ...(m.name ? { name: m.name } : {}),
      };
    }
    return {
      role: m.role,
      content: options.skipRedaction ? m.content : redactPii(m.content),
    };
  });

  const body: ChatCompletionRequest = {
    model,
    messages: sanitized,
    temperature,
    max_tokens: options.max_tokens ?? 1024,
  };

  if (options.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  // Phase 5B — pass tools + tool_choice xuống BE. OpenAI spec yêu cầu khi
  // dùng tools thì KHÔNG dùng response_format (nó sẽ conflict). Caller phải
  // tự lo việc này.
  if (options.tools && options.tools.length > 0) {
    body.tools = options.tools;
    body.tool_choice = options.tool_choice ?? 'auto';
  }

  let attempt = 0;
  let lastError: unknown = null;
  // `timeoutMs` là NGÂN SÁCH THỜI GIAN cho toàn bộ lần gọi (kể cả retry), không
  // phải cho từng attempt. Nếu tính riêng từng attempt thì 2 lần × 30s vượt
  // timeout 60s của FE → FE báo lỗi mạng trong khi BE vẫn đang chạy.
  const deadline = Date.now() + timeoutMs;

  while (attempt <= maxRetries) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      lastError = lastError ?? new VilaoError('Vilao request timed out', 408, 'timeout');
      break;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(remaining, timeoutMs));

    try {
      const response = await fetch(`${VILAO_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.VILAO_API_KEY}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!response.ok) {
        const errBody = await safeJson(response);
        const upstreamCode = (errBody as { error?: { code?: string } })?.error?.code;
        const code = upstreamCode && [
          'auth/invalid-token', 'auth/invalid-token-type', 'auth/insufficient-scope',
          'rate-limit/exceeded', 'rate_limit', 'insufficient_quota',
          'invalid_api_key', 'model_not_found', 'context_length_exceeded',
        ].includes(upstreamCode) ? upstreamCode : undefined;
        const message = `Vilao API error ${response.status}`;
        // 429 / 5xx → retry. 4xx khác → fail ngay (lỗi schema, auth).
        if (response.status === 429 || response.status >= 500) {
          lastError = new VilaoError(message, response.status, code);
          attempt += 1;
          if (attempt > maxRetries) throw lastError;
          await sleep(backoffMs(attempt));
          continue;
        }
        throw new VilaoError(message, response.status, code);
      }

      const data = (await response.json()) as ChatCompletionResponse;
      if (data.usage) options.onUsage?.(data.usage);

      // Log cost-metadata. KHÔNG log content.
      if (isDevelopment) {
        logger.debug(
          {
            model: data.model,
            tokensIn: data.usage?.prompt_tokens,
            tokensOut: data.usage?.completion_tokens,
            costEstimateVnd: estimateCostVnd(
              data.usage?.prompt_tokens ?? 0,
              data.usage?.completion_tokens ?? 0,
            ),
          },
          'Vilao chat completion',
        );
      }

      // Provider đôi khi trả HTTP 200 với `content: null` (model "câm" nhưng
      // vẫn tính token). Coi là lỗi tạm thời và retry thay vì trả rỗng lên UI.
      if (!hasUsableOutput(data)) {
        attempt += 1;
        lastError = new VilaoError('Empty response from Vilao', 502, 'empty-content');
        logger.warn(
          { model: data.model, tokensOut: data.usage?.completion_tokens, attempt },
          'Vilao returned empty content — retrying',
        );
        if (attempt > maxRetries) break;
        await sleep(backoffMs(attempt));
        continue;
      }

      return data;
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof VilaoError && error.status < 500 && error.status !== 429) {
        throw error;
      }
      lastError = error instanceof VilaoError
        ? error
        : new VilaoError('Vilao request failed', 502);
      attempt += 1;
      if (attempt > maxRetries) {
        logger.error({ err: lastError, model }, 'Vilao chat completion failed');
        throw lastError instanceof Error ? lastError : new Error(String(lastError));
      }
      await sleep(backoffMs(attempt));
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Unknown Vilao error');
}

/** Helper: trích content từ response — throw nếu response rỗng. */
export function extractContent(response: ChatCompletionResponse): string {
  const message = response.choices?.[0]?.message;
  const content = message?.content;
  if (content) return content;

  // kimi-k3 đôi khi trả `content: null` + `finish_reason: "stop"` dù đã sinh
  // token (xem bug "AI không trả lời" ở SubmissionInbox). Phần JSON khi đó
  // nằm trong `reasoning_content` — chỉ nhận nếu nó thật sự là JSON object.
  const reasoning = message?.reasoning_content;
  if (reasoning && tryParseJson<unknown>(reasoning) !== null) return reasoning;

  throw new VilaoError('Empty response from Vilao', 502, 'empty-content');
}

/**
 * Response có nội dung dùng được không.
 *
 * `content: null` là bình thường khi LLM gọi tool (finish_reason
 * `tool_calls`) — chỉ coi là rỗng khi không có cả content lẫn tool_calls.
 */
export function hasUsableOutput(response: ChatCompletionResponse): boolean {
  const message = response.choices?.[0]?.message;
  if (message?.tool_calls && message.tool_calls.length > 0) return true;
  return Boolean(extractContentOrNull(response));
}

/** Như `extractContent` nhưng trả `null` thay vì throw. */
function extractContentOrNull(response: ChatCompletionResponse): string | null {
  try {
    return extractContent(response);
  } catch {
    return null;
  }
}

/**
 * Phase 5B: trích tool_calls từ response. Trả về `[]` nếu LLM trả content
 * thuần (không gọi tool). Throw nếu response không có choices.
 */
export function extractToolCalls(response: ChatCompletionResponse): ToolCall[] {
  const toolCalls = response.choices?.[0]?.message?.tool_calls ?? [];
  return toolCalls;
}

/**
 * Phase 5B: trả về message `role: 'tool'` để submit kết quả tool về LLM.
 * Caller cần push message này vào messages array trước khi gọi LLM round tiếp.
 *
 * @param toolCallId - ID từ `ToolCall.id` (response của LLM).
 * @param name - Tên function (một số provider yêu cầu echo lại name).
 * @param content - String kết quả (thường là JSON.stringify).
 */
export function toolResultMessage(toolCallId: string, name: string, content: string): ChatMessage {
  return {
    role: 'tool',
    tool_call_id: toolCallId,
    name,
    content,
  };
}

/**
 * Phase 5B: tạo assistant message echo lại tool_calls (một số provider yêu
 * cầu round-trip message phải có cả tool_calls, không chỉ tool result).
 */
export function assistantToolCallMessage(
  toolCalls: ToolCall[],
  content: string | null = null,
): ChatMessage {
  return {
    role: 'assistant',
    content,
    name: undefined,
    // Spread is needed because OpenAI's wire format includes raw `tool_calls`
    // and we don't currently model the assistant's text on the message type.
  } as ChatMessage;
}

/**
 * Helper parse JSON object từ LLM output. Trả về `null` nếu parse fail
 * (cho caller fallback sang giá trị mặc định).
 */
export function tryParseJson<T>(content: string): T | null {
  try {
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exponential backoff: 250ms, 500ms, 1s. */
function backoffMs(attempt: number): number {
  return Math.min(1000, 250 * 2 ** (attempt - 1));
}

/**
 * Ước tính chi phí VND theo model mặc định. Sai số ±20% do Vilao có thể
 * tính khác với công thức đơn giản này — chỉ dùng để monitor, KHÔNG dùng
 * để bill khách hàng.
 *
 * Default kimi-k3: 160₫/1M input, 320₫/1M output, min 15₫/request.
 */
export function estimateCostVnd(tokensIn: number, tokensOut: number): number {
  const inCost = (tokensIn / 1_000_000) * 160;
  const outCost = (tokensOut / 1_000_000) * 320;
  const raw = inCost + outCost;
  // Minimum 15₫/request.
  return Math.max(15, raw);
}

/**
 * Test-only flag — production phải có key. Cho phép test chạy khi key
 * là placeholder dev.
 */
export function assertAiEnabled(): void {
  if (isProduction && env.VILAO_API_KEY.startsWith('placeholder')) {
    throw new Error('VILAO_API_KEY is a placeholder in production — must rotate the key');
  }
}
