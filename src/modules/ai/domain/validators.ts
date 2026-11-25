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
    /**
     * Recommendation dành cho counselor — 2-4 câu tiếng Việt.
     * Tăng lên 1000 để chứa đủ context kèm Vietnamese diacritics.
     */
    recommendation: z.string().max(1000),
    actions: z.array(z.string().min(1).max(300)).max(3),
  })
  .strict();

export const ChatAnalyzeLlmSchema = z
  .object({
    sentiment: z.enum(['positive', 'neutral', 'negative', 'anxious', 'depressed']),
    distortions: z.array(distortionSchema).max(3),
    suggestedFrameworks: z.array(z.string().min(1).max(120)).max(4),
    /**
     * Empathic reply có thể dài 2-4 câu tiếng Việt với chừng 60-120 từ —
     * ước lượng an toàn ~ 800-1000 chars (kể cả dấu và khoảng trắng).
     * Limit 500 chars trước đây fail liên tục với model `kimi-k3` nên đẩy lên 1000.
     */
    empathicReply: z.string().min(1).max(1000),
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
            reason: z.string().min(1).max(500),
          })
          .strict(),
      )
      .min(1)
      .max(3),
    socraticQuestions: z.array(z.string().min(1).max(500)).min(2).max(3),
    /**
     * Balanced thought có thể là 2-3 câu tiếng Việt — tăng lên 1000 để
     * model không bị cắt giữa chừng và fail validation.
     */
    balancedThought: z.string().min(1).max(1000),
    reframingPrompt: z.string().min(1).max(500),
  })
  .strict();

export const MatchingLlmSchema = z
  .object({
    suggestedSpecialties: z.array(z.string().min(1).max(120)).min(1).max(3),
    suggestedPopulations: z.array(z.string().min(1).max(120)).min(1).max(2),
    crisisCompetenceRequired: z.boolean(),
    /**
     * Match rationale có thể dài 2-3 câu tiếng Việt — ước lượng an toàn
     * ~ 800-1000 chars. Trước đây limit 500 khiến LLM `kimi-k3` thỉnh thoảng
     * bị reject → `result: null` trên UI → user không thấy AI rationale.
     */
    matchRationale: z.string().min(1).max(1000),
  })
  .strict();

export const CounselorSelectionLlmSchema = z
  .object({
    suggestedSpecialties: z.array(z.string().trim().min(1).max(120)).max(5),
    recommendations: z
      .array(
        z
          .object({
            counselorId: z.string().min(1).max(64),
            explanation: z.string().trim().min(1).max(1200),
          })
          .strict(),
      )
      .max(3),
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

/**
 * `kimi-k3` tự thêm `id` cho từng câu hỏi ("q1", "q2"...) dù prompt không yêu
 * cầu. Field đó vô hại nhưng nếu để `.strict()` từ chối thì cả bài quiz hợp lệ
 * bị vứt bỏ → `result: null` → UI báo "AI không trả lời". Khai báo tường minh
 * rồi loại bỏ để vẫn giữ nguyên tắc "refuse field lạ".
 */
const quizQuestionSchema = z
  .object({
    /** Model tự sinh — không dùng, loại bỏ sau khi parse. */
    id: z.string().max(20).optional(),
    type: z.enum(['mcq', 'multi', 'truefalse', 'fillblank']),
    content: z.string().min(1).max(1000),
    options: z
      .array(
        z
          .object({
            id: z.string().min(1).max(5),
            text: z.string().min(1).max(500),
            correct: z.boolean().optional(),
          })
          .strict(),
      )
      .optional(),
    correctAnswer: z.string().min(1).max(1000),
    explanation: z.string().min(1).max(1000),
  })
  .strict();

export const QuizGenLlmSchema = z
  .object({
    questions: z
      .array(quizQuestionSchema)
      .min(1)
      .max(20)
      .transform((questions) =>
        questions.map((question) => {
          const { id, ...rest } = question;
          void id;
          return rest;
        }),
      ),
  })
  .strict();

export type CrisisLlmValidated = z.infer<typeof CrisisLlmSchema>;
export type ChatAnalyzeValidated = z.infer<typeof ChatAnalyzeLlmSchema>;
export type ThoughtRecordValidated = z.infer<typeof ThoughtRecordLlmSchema>;
export type MatchingValidated = z.infer<typeof MatchingLlmSchema>;
export type SoapNoteValidated = z.infer<typeof SoapNoteLlmSchema>;
export type QuizGenValidated = z.infer<typeof QuizGenLlmSchema>;
