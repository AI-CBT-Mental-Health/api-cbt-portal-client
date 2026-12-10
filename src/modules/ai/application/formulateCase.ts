import { logger } from '../../../core/logger/logger.js';
import {
  CaseFormulationSchema,
  caseFormulationPrompt,
  type CaseFormulation,
  type CaseFormulationInput,
} from '../../intake/domain/caseFormulation.js';
import { callWithSchema } from './aiService.js';

/**
 * Sinh formulation 5P từ câu chuyện của client.
 *
 * Trả `null` khi provider lỗi HOẶC output không vượt qua schema domain.
 * Không bao giờ trả formulation rỗng/đoán: caller phải coi `null` là "chưa
 * có đánh giá" và từ chối lưu, thay vì ghi một bản ghi không dùng được cho
 * matcher hay màn hình duyệt.
 */
export async function formulateCase(
  input: CaseFormulationInput,
  meta: { userId: string },
): Promise<CaseFormulation | null> {
  try {
    const { parsed } = await callWithSchema(
      caseFormulationPrompt(input),
      {
        feature: 'case_formulation_5p',
        userId: meta.userId,
      },
      {
        schema: CaseFormulationSchema,
        max_tokens: 4096,
        timeoutMs: 50_000,
        cacheTtl: 0,
        temperature: 0.1,
      },
    );

    // `callWithSchema` đã parse, nhưng validate lại ở ranh giới service:
    // provider/parse có thể trả object không đúng bất biến domain
    // (immediateDanger ⇒ high). Không hợp lệ = không có formulation.
    const validated = CaseFormulationSchema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    logger.warn(
      { feature: 'case_formulation_5p', userId: meta.userId },
      'Case formulation unavailable',
    );
    return null;
  }
}
