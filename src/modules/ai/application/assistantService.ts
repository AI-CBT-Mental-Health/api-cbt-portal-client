import { randomUUID } from 'node:crypto';
import { VilaoError } from '../domain/llmClient.js';
import type { Db } from '../../../database/db.js';
import { env } from '../../../config/env.js';
import { cacheGet, cacheSet, queryHash } from '../../../core/cache/index.js';
import { AssistantContext, type AssistantInput } from './assistantContext.js';
import { callWithSchema } from './aiService.js';
import { logger } from '../../../core/logger/logger.js';
import { distributedSingleFlight } from '../../../core/cache/distributedSingleFlight.js';
import { AppError } from '../../../core/errors/AppError.js';
import {
  ASSISTANT_INSTRUCTIONS,
  AssistantAnswerSchema,
  assistantCacheTtl,
  validateAssistantAnswer,
  type AssistantActor,
} from '../domain/assistantPolicy.js';

export interface AssistantResponse {
  status: 'disabled' | 'ready' | 'insufficient_data' | 'quota_exceeded' | 'unavailable' | 'stale';
  sources: Array<{ id: string; label: string; href: string; updatedAt: string }>;
  generatedAt: string;
  promptVersion: string;
  draft: boolean;
  result: ReturnType<typeof validateAssistantAnswer>;
}

export class AssistantService {
  constructor(
    private readonly db: Db,
    private readonly rollout = {
      enabled: env.AI_ASSISTANT_ENABLED,
    },
  ) {}

  async run(actor: AssistantActor, input: AssistantInput): Promise<AssistantResponse> {
    return this.runAuthorized(actor, input);
  }

  private async runAuthorized(
    actor: AssistantActor,
    input: AssistantInput,
    assertOwned?: () => Promise<void>,
  ): Promise<AssistantResponse> {
    if (
      !this.rollout.enabled ||
      env.AI_ASSISTANT_DISABLED_CAPABILITIES.split(',')
        .map((value) => value.trim())
        .includes(input.capability) ||
      env.AI_ASSISTANT_DISABLED_ROLES.split(',')
        .map((value) => value.trim())
        .includes(actor.role)
    ) {
      return {
        status: 'disabled',
        sources: [],
        generatedAt: new Date().toISOString(),
        promptVersion: 'assistant-v2-role-aware',
        draft: true,
        result: null,
      };
    }
    const context = await new AssistantContext(this.db).load(actor, input);
    const sources = context.map(({ data: _data, ...metadata }) => metadata);
    const base = {
      sources,
      generatedAt: new Date().toISOString(),
      promptVersion: 'assistant-v2-role-aware',
      draft: true,
    };
    if (!context.length) return { ...base, status: 'insufficient_data', result: null };
    const ttl = input.sharedText?.trim() ? 0 : assistantCacheTtl(input.capability);
    // Version the actual authorized content, not the load timestamp.
    const key = `ai:assistant:${actor.id}:${queryHash({ role: actor.role, input, context: context.map(({ updatedAt: _time, ...item }) => item), version: base.promptVersion })}`;
    if (ttl > 0) {
      const cached = await cacheGet<unknown>(key);
      const result = cached.hit
        ? validateAssistantAnswer(
            cached.value,
            sources.map((s) => s.id),
          )
        : null;
      if (result) return { ...base, status: 'ready', result };
    }
    if (ttl > 0 && env.REDIS_ENABLED && !assertOwned) {
      try {
        // Every follower reloads authorization and context after acquiring ownership.
        return await distributedSingleFlight(key, {
          read: () => Promise.resolve(undefined),
          work: (owned) => this.runAuthorized(actor, input, owned),
          waitMs: 160_000,
        });
      } catch (error) {
        if (error instanceof AppError) throw error;
        logger.warn(
          { capability: input.capability, reason: 'coordination_failed' },
          'Assistant coordination failed',
        );
        return { ...base, status: 'unavailable', result: null };
      }
    }
    let parsed: unknown;
    try {
      ({ parsed } = await callWithSchema(
        [
          {
            role: 'system',
            content: `${ASSISTANT_INSTRUCTIONS}\nVai trò đã xác thực của người đang hỏi: ${actor.role}.\n${actor.role === 'client' ? 'Người đang hỏi là khách hàng; hướng dẫn họ xem lịch, học nội dung, nộp bài và trao đổi với người phụ trách trong phạm vi quyền của họ.' : actor.role === 'therapist' ? 'Người đang hỏi là tham vấn viên phụ trách điều trị. Dữ liệu lâm sàng trong nguồn thuộc khách hàng đang được xem, không phải của người hỏi. Hướng dẫn họ quản lý khách hàng, lịch hẹn, giao và chấm bài, theo dõi tiến trình; không yêu cầu họ tự làm bài tập hay hỏi người phụ trách như một khách hàng.' : actor.role === 'supervisor' ? 'Người đang hỏi là giám sát viên. Hướng dẫn theo vai trò giám sát và phạm vi dữ liệu được cấp; không coi họ là khách hàng.' : 'Người đang hỏi là quản trị viên. Chỉ hướng dẫn vận hành trong phạm vi quyền quản trị; không coi họ là khách hàng.'}\nKhi câu hỏi yêu cầu hướng dẫn thao tác ứng dụng, ưu tiên giải thích cách sử dụng phù hợp vai trò. Không biến câu trả lời thành bản tóm tắt điểm đánh giá hay lịch sử khách hàng. Chỉ nêu tên trang, đường dẫn và thao tác được nguồn xác nhận; nếu thiếu thông tin về nút bấm thì nói rõ, không bịa. Không áp dụng lời khuyên khủng hoảng cho người hỏi chỉ vì hồ sơ khách hàng có cảnh báo.`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              viewerRole: actor.role,
              subject:
                input.clientId && actor.role !== 'client'
                  ? 'khách hàng đang được xem'
                  : 'phạm vi của người đang hỏi',
              capability: input.capability,
              question: input.question,
              sources: context,
            }),
          },
        ],
        { feature: `assistant_${input.capability}`, userId: actor.id },
        {
          schema: AssistantAnswerSchema,
          max_tokens: 2048,
          timeoutMs: 50_000,
          cacheTtl: 0,
        },
      ));
    } catch (error) {
      const quotaExceeded = error instanceof Error && error.message === 'AI_BUDGET_EXCEEDED';
      logger.warn(
        {
          correlationId: randomUUID(),
          capability: input.capability,
          role: actor.role,
          quotaExceeded,
          reason: quotaExceeded
            ? 'quota_exceeded'
            : error instanceof VilaoError
              ? 'provider_error'
              : 'generation_failed',
          providerStatus: error instanceof VilaoError ? error.status : undefined,
          providerCode: error instanceof VilaoError ? error.code : undefined,
        },
        'Assistant generation failed',
      );
      return { ...base, status: quotaExceeded ? 'quota_exceeded' : 'unavailable', result: null };
    }
    const result = validateAssistantAnswer(
      parsed,
      sources.map((s) => s.id),
    );
    if (!result) {
      logger.warn(
        {
          correlationId: randomUUID(),
          capability: input.capability,
          role: actor.role,
          reason: parsed == null ? 'invalid_provider_output' : 'invalid_sources_or_safety',
        },
        'Assistant output rejected',
      );
      return { ...base, status: 'unavailable', result: null };
    }
    // Repeat authorization and compare content after the external call.
    let current;
    try {
      current = await new AssistantContext(this.db).load(actor, input);
    } catch (error) {
      if (error instanceof AppError && [403, 404].includes(error.status)) {
        return { ...base, sources: [], status: 'stale', result: null };
      }
      throw error;
    }
    const contentVersion = (items: typeof context) =>
      queryHash(items.map(({ updatedAt: _time, ...item }) => item));
    if (contentVersion(current) !== contentVersion(context))
      return { ...base, status: 'stale', result: null };
    if (assertOwned) await assertOwned();
    if (ttl > 0) await cacheSet(key, result, ttl);
    return { ...base, status: 'ready', result };
  }
}
