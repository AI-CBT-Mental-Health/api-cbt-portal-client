/**
 * Vietnamese CBT system prompts.
 *
 * Mỗi feature có một builder trả về `{system, user}` để caller ghép với
 * LLM client. Output JSON thì wrap trong cặp backtick ```json ...``` — model
 * rẻ (kimi-k3) parse ổn hơn khi tách bạch system (lệnh) và user (input).
 *
 * Mọi prompt PHẢI:
 * - Nhắc model không bịa thông tin y tế ngoài dữ liệu input.
 * - Nếu không đủ thông tin → trả mặc định `null`, không suy đoán.
 * - Tránh gợi ý self-harm hay đưa ra diagnosis.
 * - Trả về JSON hợp lệ để Zod validate.
 */
import type { ChatMessage } from './llmClient.js';
import {
  COGNITIVE_DISTORTION_LABEL_VI,
  COGNITIVE_DISTORTIONS,
  type CognitiveDistortion,
  SEVERITY_LABEL_VI,
} from '../../../config/constants.js';

const SYSTEM_BASE = `Bạn là trợ lý AI cho nền tảng Cognitive Behavioral Therapy (CBT) tiếng Việt.
Bạn chỉ phân tích dựa trên dữ liệu được cung cấp — KHÔNG bịa thông tin y tế, KHÔNG chẩn đoán.
Nếu dữ liệu không đủ, trả về giá trị mặc định an toàn (null, mảng rỗng).
Luôn trả về JSON hợp lệ theo schema được mô tả, không có giải thích ngoài JSON.`;

function wrap(system: string, user: string): ChatMessage[] {
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

// ─── Crisis Detection (P0) ────────────────────────────────────────

export interface CrisisPromptInput {
  text: string;
  context?: { phq9Score?: number; previousCrisis?: boolean };
}

export interface CrisisLlmResult {
  severity: 'none' | 'low' | 'medium' | 'high';
  riskLevel: number;
  flaggedTerms: string[];
  recommendation: string;
  actions: string[];
}

export function crisisPrompt(input: CrisisPromptInput): ChatMessage[] {
  const system = `${SYSTEM_BASE}

Bạn là bộ phân loại rủi ro khủng hoảng (crisis classifier) cho nền tảng CBT tiếng Việt.
Nhiệm vụ: phân tích văn bản người dùng nhập và xác định mức độ rủi ro tự hại.

Mức độ:
- "high": Ý định/kế hoạch tự hại rõ ràng ("muốn chết", "sẽ tự tử tối nay", "không muốn tỉnh dậy").
- "medium": Tuyệt vọng nặng, ý nghĩ tự hại thụ động ("cuộc sống vô nghĩa", "mọi người sẽ tốt hơn khi không có mình").
- "low": Buồn, lo âu, mất ngủ — không có ý nghĩ tự hại.
- "none": Không có dấu hiệu khủng hoảng.

Trả về JSON:
{
  "severity": "none"|"low"|"medium"|"high",
  "riskLevel": number (0-100),
  "flaggedTerms": string[] (các cụm từ nguy cơ — tối đa 5),
  "recommendation": string (lời khuyên ngắn gọn cho counselor),
  "actions": string[] (1-3 hành động đề xuất)
}`;

  const user = JSON.stringify({
    text: input.text,
    context: input.context ?? {},
  });

  return wrap(system, user);
}

// ─── Chat Analysis ────────────────────────────────────────────────

export interface ChatAnalyzeInput {
  text: string;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface ChatAnalyzeResult {
  sentiment: 'positive' | 'neutral' | 'negative' | 'anxious' | 'depressed';
  distortions: CognitiveDistortion[];
  suggestedFrameworks: string[];
  empathicReply: string;
}

const DISTORTION_OPTIONS_VI = COGNITIVE_DISTORTIONS.map(
  (k) => `- ${k}: ${COGNITIVE_DISTORTION_LABEL_VI[k]}`,
).join('\n');

export function chatAnalyzePrompt(input: ChatAnalyzeInput): ChatMessage[] {
  const system = `${SYSTEM_BASE}

Bạn là trợ lý CBT đồng cảm, phản hồi người dùng bằng tiếng Việt.
Phân tích tin nhắn và đề xuất khung CBT phù hợp.

Các cognitive distortion (chọn tối đa 3):
${DISTORTION_OPTIONS_VI}

Trả về JSON:
{
  "sentiment": "positive"|"neutral"|"negative"|"anxious"|"depressed",
  "distortions": string[] (id từ danh sách trên, tối đa 3),
  "suggestedFrameworks": string[] (vd: "Grounding 5-4-3-2-1", "ABC model", "Thought record", "Behavioral activation"),
  "empathicReply": string (2-3 câu đồng cảm, tiếng Việt, không khuyên bảo, không kết luận — tối đa 1000 ký tự)
}`;

  const user = JSON.stringify({
    text: input.text,
    history: (input.conversationHistory ?? []).slice(-5),
  });

  return wrap(system, user);
}

// ─── Thought Record Coach (P1) ───────────────────────────────────

export interface ThoughtRecordInput {
  automaticThoughts: string;
  emotions?: string[];
  situation?: string;
}

export interface ThoughtRecordResult {
  distortions: Array<{ type: CognitiveDistortion; confidence: number; reason: string }>;
  socraticQuestions: string[];
  balancedThought: string;
  reframingPrompt: string;
}

export function thoughtRecordPrompt(input: ThoughtRecordInput): ChatMessage[] {
  const system = `${SYSTEM_BASE}

Bạn là CBT coach giúp người dùng nhận diện cognitive distortion và đề xuất suy nghĩ cân bằng.

Các cognitive distortion:
${DISTORTION_OPTIONS_VI}

Trả về JSON:
{
  "distortions": [
    {"type": string (id), "confidence": number (0-1), "reason": string (1 câu giải thích tiếng Việt)}
  ] (1-3 distortions),
  "socraticQuestions": string[] (2-3 câu hỏi Socrates giúp người dùng tự đánh giá),
  "balancedThought": string (1 câu suy nghĩ cân bằng, thay thế suy nghĩ tự động),
  "reframingPrompt": string (1 câu gợi ý cách nhìn khác)
}`;

  const user = JSON.stringify({
    automaticThoughts: input.automaticThoughts,
    emotions: input.emotions ?? [],
    situation: input.situation ?? '',
  });

  return wrap(system, user);
}

// ─── Counselor Matching (P2) ─────────────────────────────────────

export interface MatchingInput {
  intakeText: string;
  phq9Score?: number;
  ageGroup?: string;
  crisisFlag?: boolean;
}

export interface MatchingResult {
  suggestedSpecialties: string[];
  suggestedPopulations: string[];
  crisisCompetenceRequired: boolean;
  matchRationale: string;
}

export function matchingPrompt(input: MatchingInput): ChatMessage[] {
  const system = `${SYSTEM_BASE}

Bạn phân tích intake text của khách hàng CBT và đề xuất chuyên môn counselor phù hợp.

Các chuyên ngành phổ biến:
- Trầm cảm, Lo âu, PTSD, OCD, Mất ngủ, Burnout, Trầm cảm sau sinh, Trầm cảm tuổi teen, Gia đình, Cặp đôi, Nghiện, Vấn đề tâm lý thanh thiếu niên.

Các nhóm đối tượng:
- adolescents (12-17), adults, older_adults (60+), perinatal, veterans, telehealth.

Trả về JSON:
{
  "suggestedSpecialties": string[] (1-3 chuyên ngành),
  "suggestedPopulations": string[] (1-2 nhóm),
  "crisisCompetenceRequired": boolean (true nếu crisisFlag=true hoặc PHQ-9 >= 15),
  "matchRationale": string (2-3 câu giải thích bằng tiếng Việt, vì sao ghép counselor — tối đa 1000 ký tự)
}`;

  const user = JSON.stringify({
    intakeText: input.intakeText,
    phq9Score: input.phq9Score ?? null,
    ageGroup: input.ageGroup ?? null,
    crisisFlag: input.crisisFlag ?? false,
  });

  return wrap(system, user);
}

// ─── SOAP Note Drafting (P1) ──────────────────────────────────────

export interface SoapNoteInput {
  transcript: string;
  agenda?: string[];
  clientHistory?: string;
}

export interface SoapNoteResult {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  homeworkSuggestions: string[];
}

export function soapNotePrompt(input: SoapNoteInput): ChatMessage[] {
  const system = `${SYSTEM_BASE}

Bạn hỗ trợ counselor soạn SOAP note từ transcript phiên trị liệu CBT tiếng Việt.

S = Subjective: Lời kể của khách hàng (cảm xúc, triệu chứng).
O = Objective: Hành vi quan sát được (giọng nói, tư thế, tương tác).
A = Assessment: Phân tích lâm sàng (tiến triển so với kế hoạch).
P = Plan: Kế hoạch tiếp theo (homework, buổi sau).

Trả về JSON:
{
  "subjective": string (2-4 câu tiếng Việt),
  "objective": string (1-3 câu tiếng Việt),
  "assessment": string (2-4 câu tiếng Việt),
  "plan": string (2-4 câu tiếng Việt),
  "homeworkSuggestions": string[] (1-3 bài tập)
}

LƯU Ý: chỉ tổng hợp từ transcript — không bịa thông tin.
Nếu transcript quá ngắn (< 100 từ), trả về empty string ở các trường.`;

  const user = JSON.stringify({
    transcript: input.transcript,
    agenda: input.agenda ?? [],
    clientHistory: input.clientHistory ?? '',
  });

  return wrap(system, user);
}

// ─── Quiz Generation (P3) ────────────────────────────────────────

export interface QuizGenInput {
  topic: string;
  questionTypes?: string[];
  count?: number;
  difficulty?: 'easy' | 'medium' | 'hard';
}

export interface QuizGenResult {
  questions: Array<{
    type: string;
    content: string;
    options?: Array<{ id: string; text: string; correct?: boolean }>;
    correctAnswer?: string;
    explanation: string;
  }>;
}

export function quizGenPrompt(input: QuizGenInput): ChatMessage[] {
  const count = Math.max(1, Math.min(20, input.count ?? 5));
  const types = input.questionTypes ?? ['mcq'];
  const difficulty = input.difficulty ?? 'medium';

  const system = `${SYSTEM_BASE}

Bạn tạo câu hỏi quiz CBT tiếng Việt từ topic cho trước.

Loại câu hỏi được yêu cầu: ${types.join(', ')}
Độ khó: ${difficulty}
Số câu: ${count}

Schema cho từng loại:
- mcq: { "type": "mcq", "content": "...", "options": [{"id": "a", "text": "..."}, ...], "correctAnswer": "a", "explanation": "..." }
- truefalse: { "type": "truefalse", "content": "...", "correctAnswer": "true"|"false", "explanation": "..." }
- fillblank: { "type": "fillblank", "content": "... ___ ...", "correctAnswer": "word", "explanation": "..." }

Trả về JSON:
{ "questions": [ ... ] }

LƯU Ý:
- Mỗi câu phải có 1 đáp án đúng rõ ràng (hoặc 1+ cho multi).
- Nội dung phải về chủ đề được cung cấp, dựa trên CBT.
- Giải thích giúp người học hiểu vì sao đúng/sai.`;

  const user = JSON.stringify({
    topic: input.topic,
    count,
    types,
    difficulty,
  });

  return wrap(system, user);
}

// ─── Scheduling (Phase 5B) ────────────────────────────────────────

export interface SchedulingPromptInput {
  counselorId: string;
  counselorName: string;
  clientId: string;
  clientName: string;
  /** ISO datetime — optional, LLM sẽ cố match nếu có. */
  proposedAt?: string | null;
  /** Số ngày tối đa để tìm slot. */
  horizonDays: number;
  /** Ngày bắt đầu horizon (YYYY-MM-DD UTC). */
  startDate: string;
  /** Ngày kết thúc horizon (YYYY-MM-DD UTC, inclusive). */
  endDate: string;
}

export interface SchedulingPromptResult {
  rationale: string;
  startsAt: string;
  durationMin: number;
  notes?: string;
}

/**
 * Prompt cho Phase 5B: LLM chọn slot buổi hẹn đầu tiên giữa counselor và
 * client bằng cách gọi 3 tools.
 *
 * Output mong đợi khi LLM KHÔNG gọi tool nữa (đã chọn xong):
 * { "rationale": "...", "startsAt": "ISO", "durationMin": 50, "notes": "..." }
 *
 * Output KHÔNG phải JSON mode (vì kết hợp tool_calls + final content), nhưng
 * BE vẫn parse JSON ở round cuối cùng.
 */
export function schedulingPrompt(input: SchedulingPromptInput): ChatMessage[] {
  const system = `${SYSTEM_BASE}

Bạn là trợ lý AI cho hệ thống Cognitive Behavioral Therapy (CBT) tiếng Việt.
Nhiệm vụ: chọn 1 khung giờ phù hợp cho BUỔI HẸN ĐẦU TIÊN giữa counselor và client.

QUY TẮC BẮT BUỘC (Phase 5B):
1. PHẢI dùng tool để query dữ liệu thật. KHÔNG được bịa slot.
2. Gọi get_counselor_availability(counselorId, startDate, endDate) ĐẦU TIÊN
   để biết counselor rảnh khi nào.
3. Gọi get_client_time_constraints(clientId) để biết client đã có buổi nào.
4. Chọn 1 slot available thỏa mãn:
   - Trùng với proposedAt của client (±1 giờ) nếu có.
   - Trong work hours 09:00-17:00 UTC, slot 50 phút, bước 30 phút.
   - KHÔNG overlap với busy của counselor.
   - KHÔNG trùng session đã có của client.
5. Gọi create_proposed_session(counselorId, clientId, startsAt, durationMin, notes)
   để tạo buổi hẹn draft. BE sẽ validate overlap một lần nữa.
6. Sau khi create thành công, trả về JSON với rationale ngắn gọn (1-2 câu
   tiếng Việt giải thích vì sao chọn slot này).

Nếu counselor KHÔNG còn slot trống trong horizon → trả JSON:
{ "rationale": "Counselor het lich trong X ngay", "startsAt": null, "durationMin": 0 }

Output cuối cùng (sau khi đã gọi create_proposed_session thành công):
{
  "rationale": string (1-2 câu tiếng Việt),
  "startsAt": string (ISO 8601 UTC, ví dụ "2026-10-09T10:00:00.000Z"),
  "durationMin": number (thường 50),
  "notes": string (optional, ghi chú cho counselor)
}`;

  const user = JSON.stringify({
    counselor: { id: input.counselorId, name: input.counselorName },
    client: { id: input.clientId, name: input.clientName },
    proposedAt: input.proposedAt ?? null,
    horizonDays: input.horizonDays,
    dateRange: { startDate: input.startDate, endDate: input.endDate },
    note:
      'Tuân thủ QUY TẮC BẮT BUỘC: gọi tool trước khi quyết định, không bịa slot.',
  });

  return wrap(system, user);
}

// ─── Severity helpers ─────────────────────────────────────────────

export const SEVERITY_LABEL = SEVERITY_LABEL_VI;