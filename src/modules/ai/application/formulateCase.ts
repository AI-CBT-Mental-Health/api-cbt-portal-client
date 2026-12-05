import { logger } from '../../../core/logger/logger.js';
import {
  CaseFormulationSchema,
  caseFormulationPrompt,
  type CaseFormulation,
  type CaseFormulationInput,
} from '../../intake/domain/caseFormulation.js';
import { callWithSchema } from './aiService.js';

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
    return parsed;
  } catch {
    logger.warn(
      { feature: 'case_formulation_5p', userId: meta.userId },
      'Case formulation unavailable',
    );
    return null;
  }
}
