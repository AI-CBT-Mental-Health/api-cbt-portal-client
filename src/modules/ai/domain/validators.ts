/**
 * Zod validators cho output LLM.
 *
 * Mỗi tool output đi qua `.strict()` để phát hiện ngay nếu model trả field lạ.
 * `redisStrategy` và `redisStrategy` nguyên tắc: refuse thay vì silently accept.
 */
import { z } from 'zod';
import { COGNITIVE_DISTORTIONS } from '../../../config/constants.js';

const distortionSchema = z.enum(COGNITIVE_DISTORTIONS);

export const CrisisLlmSchema = z
  .object({
    severity: z.enum(['none', 'low', 'medium', 'high']),
    riskLevel: z.number().int().min(0).max(100),
    flaggedTerms: z.array(z.string().min(1).max(100)).max(5),
    recommendation: z.string().max(500),
    actions: z.array(z.string().min(1).max(200)).max(3),
  })
  .strict();

export const ChatAnalyzeLlmSchema = z
  .object({
    sentiment: z.enum(['positive', 'neutral', 'negative', 'anxious', 'depressed']),
    distortions: z.array(distortionSchema).max(3),
    suggestedFrameworks: z.array(z.string().min(1).max(120)).max(4),
    empathicReply: z.string().min(1).max(500),
  })
  .strict();

export const ThoughtRecordLlmSchema = z
  .object({
    distortions: z
      .array(
        z
          .object({
            type: distortionSchema,
            confidence: z.number().min(0).max(1),
            reason: z.string().min(1).max(300),
          })
          .strict(),
      )
      .min(1)
      .max(3),
    socraticQuestions: z.array(z.string().min(1).max(300)).min(2).max(3),
    balancedThought: z.string().min(1).max(500),
    reframingPrompt: z.string().min(1).max(300),
  })
  .strict();

export const MatchingLlmSchema = z
  .object({
    suggestedSpecialties: z.array(z.string().min(1).max(120)).min(1).max(3),
    suggestedPopulations: z.array(z.string().min(1).max(120)).min(1).max(2),
    crisisCompetenceRequired: z.boolean(),
    matchRationale: z.string().min(1).max(500),
  })
  .strict();

export const SoapNoteLlmSchema = z
  .object({
    subjective: z.string().max(1500),
    objective: z.string().max(1000),
    assessment: z.string().max(1500),
    plan: z.string().max(1500),
    homeworkSuggestions: z.array(z.string().min(1).max(200)).max(3),
  })
  .strict();

export const QuizGenLlmSchema = z
  .object({
    questions: z
      .array(
        z
          .object({
            type: z.enum(['mcq', 'multi', 'truefalse', 'fillblank']),
            content: z.string().min(1).max(500),
            options: z
              .array(
                z
                  .object({
                    id: z.string().min(1).max(5),
                    text: z.string().min(1).max(300),
                    correct: z.boolean().optional(),
                  })
                  .strict(),
              )
              .optional(),
            correctAnswer: z.string().min(1).max(500),
            explanation: z.string().min(1).max(500),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

export type CrisisLlmValidated = z.infer<typeof CrisisLlmSchema>;
export type ChatAnalyzeValidated = z.infer<typeof ChatAnalyzeLlmSchema>;
export type ThoughtRecordValidated = z.infer<typeof ThoughtRecordLlmSchema>;
export type MatchingValidated = z.infer<typeof MatchingLlmSchema>;
export type SoapNoteValidated = z.infer<typeof SoapNoteLlmSchema>;
export type QuizGenValidated = z.infer<typeof QuizGenLlmSchema>;