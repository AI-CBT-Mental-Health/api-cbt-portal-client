/**
 * Policy cho AI-assisted worksheet review (bản nháp chấm bài do AI hỗ trợ).
 *
 * ## Nguyên tắc nguồn
 *
 * Hướng dẫn dùng để soi bài nộp được trích từ **Provider Guide to Brief CBT**
 * — bản dịch tiếng Việt (`research/A_PROVIDER'S_GUIDE_TO_BRIEF_COGNITIVE_
 * BEHAVIORAL_THERAPY.vi.md`), Module 10: Bài tập về nhà. Guide nói rõ:
 *
 * - Mẹo 6 (tr. 69): "luôn hỏi về và rà soát bài tập về nhà ở phiên ngay sau
 *   khi bạn giao" — và nếu bệnh nhân chưa hoàn thành thì dùng giờ phiên để
 *   hoàn thành giúp, điều này "cũng có thể giúp xác định những khía cạnh của
 *   kỹ năng cần được xem xét lại".
 * - Mẹo 4 (tr. 68): việc không hoàn thành bài tập "là cơ hội để bạn đánh giá
 *   lý do không tuân thủ" — mức độ động lực, khả năng theo đuổi, mức độ khó
 *   chịu — chứ không phải để trừ điểm.
 * - Vấn đề tâm lý (tr. 70): bài tập "không phải là để tìm ra 'câu trả lời
 *   đúng'", và người bệnh nhân "nên tập trung vào việc ghi lại cảm xúc và suy
 *   nghĩ thật, không quá bận tâm đến chính tả, ngữ pháp, hay hình thức".
 * - Mẹo 1 (tr. 67) và Mẹo 7 (tr. 69): không có khuôn mẫu nào phù hợp cho tất
 *   cả, và cần dự đoán trước các vấn đề khi hoàn thành bài tập.
 *
 * ## Vì sao KHÔNG có điểm số
 *
 * Guide **không** định nghĩa thang điểm cho bài tập — và nói rõ bài tập không
 * phải để tìm đáp án đúng. Mọi con số do AI sinh ra (kể cả "điểm" suy ra từ
 * độ dài bài) là số liệu không có nguồn. Vì vậy bản nháp chỉ gồm:
 *   - checklist trạng thái hoàn thành (có / chưa có / chưa rõ),
 *   - ghi chú tham vấn (nhận xét định hướng, không phải điểm),
 *   - câu hỏi gợi mở cho buổi sau.
 *
 * Thang điểm thủ công của tham vấn viên (`reviewSchema` trong
 * `submissionPolicy.ts`) được giữ nguyên và không bị bản nháp AI đụng vào.
 */
import { z } from 'zod';

/** Một nguồn hướng dẫn có thể trích dẫn — mỗi entry gắn với một đoạn guide. */
export const worksheetGuidanceSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(1).max(200),
  /** Trích nguyên văn đoạn guide (bản dịch tiếng Việt) làm căn cứ. */
  passage: z.string().trim().min(40).max(4000),
  /** Trích dẫn để tham vấn viên tự tra lại. */
  reference: z.string().trim().min(1).max(200),
});
export type WorksheetGuidance = z.infer<typeof worksheetGuidanceSchema>;

/**
 * Catalogue hướng dẫn dùng được cho việc xem lại bài tập.
 *
 * Chỉ gồm những đoạn trong Provider Guide thực sự nói về **xem lại và phản
 * hồi bài tập**. Không có entry nào định nghĩa thang điểm — vì guide không
 * định nghĩa thang điểm.
 */
export const WORKSHEET_GUIDANCE_SOURCES: readonly WorksheetGuidance[] = [
  {
    id: 'homework-review',
    title: 'Luôn hỏi về và rà soát bài tập về nhà',
    passage:
      'Để nhấn mạnh tầm quan trọng của bài tập về nhà, luôn hỏi về và rà soát bài tập về nhà ở phiên ngay sau khi bạn giao. Nếu bệnh nhân không hoàn thành bài tập về nhà, hãy dùng thời gian phiên, nếu có thể, để hoàn thành bài tập, điều này cũng có thể giúp xác định những khía cạnh của kỹ năng cần được xem xét lại.',
    reference: 'Provider Guide to Brief CBT — Module 10: Bài tập về nhà, mẹo 6 (tr. 69)',
  },
  {
    id: 'homework-compliance',
    title: 'Không hoàn thành bài tập là cơ hội để tìm hiểu lý do',
    passage:
      'Đừng trách móc bệnh nhân vì chưa hoàn thành bài tập về nhà, nhưng cũng đừng coi nhẹ giá trị của nó. Nếu một bệnh nhân không hoàn thành bài tập về nhà — điều này thường xuyên xảy ra — bạn có thể tìm hiểu về mức độ động lực, khả năng theo đuổi, hoặc mức độ khó chịu của bệnh nhân. Việc không hoàn thành bài tập về nhà là cơ hội để bạn đánh giá lý do không tuân thủ của bệnh nhân.',
    reference: 'Provider Guide to Brief CBT — Module 10: Bài tập về nhà, mẹo 4 (tr. 68)',
  },
  {
    id: 'homework-not-right-answer',
    title: 'Bài tập không phải để tìm đáp án đúng',
    passage:
      'Hãy làm rõ rằng bài tập không phải là để tìm ra "câu trả lời đúng", và rằng họ nên tập trung vào việc ghi lại cảm xúc và suy nghĩ thật, không quá bận tâm đến chính tả, ngữ pháp, hay hình thức của bài tập.',
    reference: 'Provider Guide to Brief CBT — Module 10: Bài tập về nhà, Vấn đề tâm lý (tr. 70)',
  },
  {
    id: 'homework-tailoring',
    title: 'Không có khuôn mẫu nào phù hợp với tất cả',
    passage:
      'Luôn điều chỉnh bài tập cho phù hợp với bệnh nhân. Trình độ đọc; mong muốn thay đổi; chức năng nhận thức; và thậm chí giai đoạn sống của họ quyết định lượng và loại bài tập về nhà nào phù hợp nhất với họ.',
    reference: 'Provider Guide to Brief CBT — Module 10: Bài tập về nhà, mẹo 1 (tr. 67)',
  },
  {
    id: 'homework-barriers',
    title: 'Dự đoán và chuẩn bị cho các vấn đề khi hoàn thành',
    passage:
      'Với vài bài tập về nhà đầu tiên, hãy giúp giải quyết vấn đề bằng cách gợi ra phản hồi về nó và lên kế hoạch khi nào và bằng cách nào nó sẽ được hoàn thành. Các bài tập có thể được lên lịch vào một ngày và giờ cụ thể để vượt qua các rào cản.',
    reference: 'Provider Guide to Brief CBT — Module 10: Bài tập về nhà, mẹo 7 (tr. 69)',
  },
] as const;

/** Id hợp lệ của catalogue — dùng để chặn model trích dẫn nguồn ngoài danh mục. */
export const WORKSHEET_GUIDANCE_IDS = WORKSHEET_GUIDANCE_SOURCES.map((source) => source.id);

/** Một mục checklist mức độ hoàn thành — không kèm điểm. */
export const completionChecklistSchema = z
  .object({
    label: z.string().trim().min(1).max(200),
    status: z.enum(['completed', 'not_completed', 'unclear']),
    note: z.string().trim().max(500).default(''),
  })
  .strict();
export type CompletionChecklistItem = z.infer<typeof completionChecklistSchema>;

/**
 * Hình dạng bản nháp AI.
 *
 * `.strict()` để một field lạ (nhất là `score` / `maxScore`) bị reject thay vì
 * lọt vào kết quả — model đôi khi tự thêm "điểm" vào output.
 */
export const aiReviewDraftSchema = z
  .object({
    summary: z.string().trim().min(1).max(2000),
    checklist: z.array(completionChecklistSchema).max(20).default([]),
    observations: z.array(z.string().trim().min(1).max(1000)).max(10).default([]),
    nextStepQuestions: z.array(z.string().trim().min(1).max(500)).max(10).default([]),
    guidanceIds: z.array(z.enum(WORKSHEET_GUIDANCE_IDS as [string, ...string[]])).max(10),
  })
  .strict();
export type AiReviewDraft = z.infer<typeof aiReviewDraftSchema>;

/** Body của request tạo bản nháp — bắt buộc có version để gắn đúng bài nộp. */
export const reviewDraftRequestSchema = z
  .object({
    version: z.number().int().min(1),
  })
  .strict();
export type ReviewDraftRequest = z.infer<typeof reviewDraftRequestSchema>;

/** Tệp đính kèm trong bài nộp (metadata, không phải nội dung nhị phân). */
export interface SubmissionAttachmentMeta {
  id: string;
  name?: string;
  mime?: string;
  size?: number;
  /** Văn bản đã trích xuất được — chỉ có với tệp văn bản thuần. */
  extractedText?: string;
}

/** Kết quả trích xuất văn bản từ bài nộp. */
export interface SubmissionTextExtraction {
  text: string;
  /** Có đọc được nội dung nào không. */
  extracted: boolean;
  /** Tệp đính kèm không đọc được văn bản — nói thẳng thay vì giả vờ đã đọc. */
  unreadableAttachments: Array<{ id: string; name: string; mime: string }>;
}

/**
 * Trích văn bản từ bài nộp.
 *
 * Chỉ dùng `text` và `html` do **client gửi lên** cùng với metadata tệp
 * đính kèm. Không tự mở file binary: server không có text extractor cho
 * PDF/Word/Excel, và bịa nội dung file là vi phạm nguyên tắc "nói đúng sự
 * thật". Tệp không kèm `extractedText` → đánh dấu là không đọc được.
 */
export function extractSubmissionText(answer: {
  text?: string | null;
  html?: string | null;
  attachments?: SubmissionAttachmentMeta[] | null;
}): SubmissionTextExtraction {
  const parts: string[] = [];
  const plain = answer.text?.trim();
  if (plain) parts.push(plain);
  const html = answer.html?.trim();
  if (html && html !== plain) {
    const stripped = html
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();
    if (stripped) parts.push(stripped);
  }
  const unreadableAttachments: Array<{ id: string; name: string; mime: string }> = [];
  for (const attachment of answer.attachments ?? []) {
    const extracted = attachment.extractedText?.trim();
    if (extracted) parts.push(`[${attachment.name ?? attachment.id}]\n${extracted}`);
    else
      unreadableAttachments.push({
        id: attachment.id,
        name: attachment.name ?? attachment.id,
        mime: attachment.mime ?? 'application/octet-stream',
      });
  }
  const text = parts.join('\n\n').trim();
  return { text, extracted: text.length > 0, unreadableAttachments };
}

/**
 * Lấy các nguồn hướng dẫn theo id — chỉ trả về entry có thật trong catalogue.
 *
 * Không tự chế ra hướng dẫn khi id không tồn tại: thiếu hướng dẫn thì phải
 * báo "không đủ hướng dẫn có nguồn" chứ không đoán.
 */
export function buildReviewGuidanceSources(ids: readonly string[]): WorksheetGuidance[] {
  const wanted = new Set(ids);
  return WORKSHEET_GUIDANCE_SOURCES.filter((source) => wanted.has(source.id));
}
