/**
 * Contract cho AI-assisted worksheet review (bản nháp chấm bài).
 *
 * ## Vì sao KHÔNG có điểm số trong bản nháp AI
 *
 * Provider Guide (Module 10: Homework) không định nghĩa thang điểm cho
 * bài tập. Nó nói rõ bài tập "không phải để tìm đáp án đúng" và việc chấm
 * là để xác định "các khía cạnh của kỹ năng cần được xem lại". Vì vậy
 * bản nháp AI chỉ gồm:
 *   - checklist mức độ hoàn thành (có/không/chưa rõ),
 *   - ghi chú tham vấn (nhận xét định hướng, không phải điểm),
 *   - câu hỏi gợi mở cho buổi sau.
 *
 * Không có `score`, không có `maxScore`, không suy ra điểm từ độ dài text.
 * Thang điểm thủ công của tham vấn viên (`reviewSchema`) được giữ nguyên.
 */
import { describe, expect, it } from 'vitest';
import {
  aiReviewDraftSchema,
  completionChecklistSchema,
  worksheetGuidanceSchema,
  reviewDraftRequestSchema,
  extractSubmissionText,
  buildReviewGuidanceSources,
  WORKSHEET_GUIDANCE_SOURCES,
} from '../../src/modules/exercises/domain/worksheetReviewPolicy.js';

describe('worksheet review draft contracts', () => {
  it('never exposes a numeric score in the AI draft schema', () => {
    const parsed = aiReviewDraftSchema.safeParse({
      summary: 'Bài nộp có đầy đủ các ô cần thiết.',
      checklist: [{ label: 'Tình huống', status: 'completed', note: '' }],
      observations: ['Có dữ liệu ở cả hai phía bằng chứng.'],
      nextStepQuestions: ['Suy nghĩ tự động này dựa trên điều gì?'],
      guidanceIds: ['homework-review'],
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).not.toHaveProperty('score');
    expect(parsed.data).not.toHaveProperty('maxScore');
    expect(parsed.data).not.toHaveProperty('criteria');
    expect(Object.keys(parsed.data)).not.toContain('totalScore');
  });

  it('rejects a draft that claims a numeric grade', () => {
    const result = aiReviewDraftSchema.safeParse({
      summary: 'Xuất sắc',
      checklist: [],
      observations: [],
      nextStepQuestions: [],
      guidanceIds: ['homework-review'],
      score: 85,
    });
    expect(result.success).toBe(false);
  });

  it('requires each checklist entry to be completed, incomplete or unclear', () => {
    const base = {
      label: 'Bằng chứng ủng hộ',
      status: 'completed',
      note: '',
    };
    expect(completionChecklistSchema.safeParse(base).success).toBe(true);
    expect(
      completionChecklistSchema.safeParse({ ...base, status: 'not_completed' }).success,
    ).toBe(true);
    expect(completionChecklistSchema.safeParse({ ...base, status: 'unclear' }).success).toBe(true);
    expect(completionChecklistSchema.safeParse({ ...base, status: 'partial' }).success).toBe(false);
    expect(completionChecklistSchema.safeParse({ ...base, status: 'completed', label: ' ' }).success).toBe(
      false,
    );
  });

  it('rejects guidance references that are not part of the sourced catalogue', () => {
    const result = aiReviewDraftSchema.safeParse({
      summary: 'Tóm tắt',
      checklist: [],
      observations: [],
      nextStepQuestions: [],
      guidanceIds: ['made-up-source'],
    });
    expect(result.success).toBe(false);
  });

  it('keeps every guidance catalogue entry traceable to a sourced passage', () => {
    expect(WORKSHEET_GUIDANCE_SOURCES.length).toBeGreaterThan(0);
    for (const source of WORKSHEET_GUIDANCE_SOURCES) {
      expect(source.id).toMatch(/^[a-z0-9-]+$/);
      expect(source.title.length).toBeGreaterThan(0);
      expect(source.passage.length).toBeGreaterThan(40);
      expect(source.reference.length).toBeGreaterThan(0);
      expect(source.passage).not.toMatch(/points?|score|grade|điểm số/i);
    }
    expect(worksheetGuidanceSchema.array().safeParse(WORKSHEET_GUIDANCE_SOURCES).success).toBe(
      true,
    );
  });

  it('requires a submitted version identifier to bind the draft to one submission', () => {
    expect(reviewDraftRequestSchema.safeParse({ version: 2 }).success).toBe(true);
    expect(reviewDraftRequestSchema.safeParse({}).success).toBe(false);
    expect(reviewDraftRequestSchema.safeParse({ version: 0 }).success).toBe(false);
  });
});

describe('submission text extraction for AI review', () => {
  it('reports no extractable text instead of inventing content', () => {
    const result = extractSubmissionText({ text: '', html: '', attachments: [] });
    expect(result.text).toBe('');
    expect(result.extracted).toBe(false);
    expect(result.unreadableAttachments).toEqual([]);
  });

  it('extracts plain text from a submitted answer', () => {
    const result = extractSubmissionText({
      text: 'Suy nghĩ tự động: Tôi thất bại.',
      html: '<p>Suy nghĩ tự động</p>',
      attachments: [],
    });
    expect(result.extracted).toBe(true);
    expect(result.text).toContain('Tôi thất bại');
  });

  it('lists attachments whose text could not be read honestly', () => {
    const result = extractSubmissionText({
      text: '',
      html: '',
      attachments: [
        { id: 'f1', name: 'worksheet.pdf', mime: 'application/pdf', size: 1024 },
        { id: 'f2', name: 'notes.txt', mime: 'text/plain', size: 12, extractedText: 'nội dung' },
      ],
    });
    expect(result.extracted).toBe(true);
    expect(result.unreadableAttachments.map((file) => file.id)).toEqual(['f1']);
    expect(result.text).toContain('nội dung');
  });
});

describe('guidance source assembly', () => {
  it('returns only sourced guidance entries for the requested worksheet', () => {
    const sources = buildReviewGuidanceSources(['homework-review', 'homework-compliance']);
    expect(sources.map((source) => source.id)).toEqual([
      'homework-review',
      'homework-compliance',
    ]);
  });

  it('returns an empty list when no guidance is available for the worksheet', () => {
    expect(buildReviewGuidanceSources(['not-a-real-guidance-id'])).toEqual([]);
  });
});
