/**
 * Hợp đồng của `WorksheetReviewService` — bản nháp chấm bài do AI hỗ trợ.
 *
 * Nguyên tắc bắt buộc:
 *  1. Bản nháp gắn với ĐÚNG một phiên bản bài nộp (version) — không dùng
 *     bài nộp mới nhất nếu người dùng đang xem bản cũ.
 *  2. Không bao giờ tự chấm điểm, tự công bố, hay tự đổi trạng thái bài.
 *  3. Chỉ dùng hướng dẫn có nguồn thật; thiếu hướng dẫn → báo rõ
 *     `insufficient_guidance` chứ không bịa tiêu chí.
 *  4. Tệp đính kèm không đọc được văn bản → nói thẳng, không giả vờ đã đọc.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';

const mocks = vi.hoisted(() => ({
  completion: vi.fn(),
}));

vi.mock('../../src/modules/ai/application/aiService.js', () => ({
  callWithSchema: mocks.completion,
}));

import { WorksheetReviewService } from '../../src/modules/exercises/application/worksheetReviewService.js';
import type { Db } from '../../src/database/db.js';
import { AppError } from '../../src/core/errors/AppError.js';

const therapist = { id: 't1', role: 'therapist' as const };

/**
 * Mock Drizzle query builder.
 *
 * `select()` trả về builder nối chuỗi: `from().where().orderBy()` hoặc
 * `from().where()` — giống Drizzle thật. Builder resolve theo tập hàng đã
 * chuẩn bị khi được `await` (await một builder = await `then`).
 *
 * Tập hàng được chọn theo **bảng** mà `from()` nhận — cần thiết vì service
 * gọi `select()` không chọn cột cho cả bài tập lẫn version.
 */
function createQuery(rowsFor: (table: unknown) => unknown[]) {
  const builder = {
    table: undefined as unknown,
    filter: undefined as unknown,
    from: vi.fn((table: unknown) => {
      builder.table = table;
      return builder;
    }),
    where: vi.fn((condition: unknown) => {
      builder.filter = condition;
      return builder;
    }),
    orderBy: vi.fn(() => builder),
    top: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    offset: vi.fn(() => builder),
    then: (resolve: (value: unknown[]) => unknown, reject?: (reason: unknown) => unknown) => {
      let rows = rowsFor(builder.table);
      const wanted = whereVersion(builder.filter);
      if (wanted !== undefined) {
        rows = rows.filter((row) => {
          const record = row as Record<string, unknown>;
          return record.version === wanted;
        });
      }
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return builder;
}

/** Bảng nào đang được truy vấn — dùng để mock trả đúng tập hàng. */
function tableName(table: unknown): string {
  if (!table) return '';
  try {
    return getTableName(table as Parameters<typeof getTableName>[0]).toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Bóc giá trị **version** nằm trong điều kiện `where`.
 *
 * Drizzle gom điều kiện vào `SQL.queryChunks`. Với `AND(...)`, chunk cấp ngoài
 * là chuỗi nối + các `SQL` con; giá trị so sánh nằm trong `Param` bên trong
 * `SQL` con. Điều kiện truy vấn version là `AND(exerciseId = ?, version = ?)`
 * nên ta lấy giá trị **số**.
 *
 * Mock dùng cách này để lọc đúng version được yêu cầu: nếu không, mọi version
 * trong bảng đều khớp và test "bài nộp đã thay đổi" sẽ không bao giờ fail.
 */
function whereVersion(condition: unknown): number | undefined {
  const chunks = (condition as { queryChunks?: unknown[] } | undefined)?.queryChunks;
  if (!Array.isArray(chunks)) return undefined;
  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== 'object') continue;
    const value = (chunk as { value?: unknown }).value;
    if (typeof value === 'number') return value;
    // `SQL` con → đệ quy xuống.
    const nested = whereVersion(chunk);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function dbWith(overrides: {
  exercise?: Record<string, unknown>;
  versions?: Record<string, unknown>[];
  files?: Record<string, unknown>[];
}) {
  const exercise = {
    id: 'ex-1',
    clientId: 'c1',
    counselorId: 't1',
    title: 'Nhật ký suy nghĩ 7 cột',
    description: 'Hoàn thành 7 cột cho một tình huống.',
    status: 'submitted',
    deletedAt: null,
    // Ảnh chụp worksheet có trích dẫn giáo trình → có nguồn hướng dẫn để
    // đối chiếu. Bài tập không có snapshot → `insufficient_guidance`.
    worksheetSnapshot: JSON.stringify({
      handoutId: 'thought-record-7col',
      title: 'Nhật ký suy nghĩ 7 cột',
      source: 'Provider Guide p.145',
      fields: [{ id: 'situation', label: 'Tình huống', type: 'text' }],
    }),
    ...overrides.exercise,
  };
  const versions = overrides.versions ?? [];
  const files = overrides.files ?? [];

  const db = {
    select: vi.fn((fields?: unknown) => {
      const columns = (fields ?? {}) as Record<string, unknown>;
      // select({ id, name, mime, size }) → truy vấn tệp đính kèm.
      if ('mime' in columns) return createQuery(() => files);
      return createQuery((table) => {
        const name = tableName(table);
        if (name.includes('version')) return versions;
        if (name.includes('file')) return files;
        return [exercise];
      });
    }),
  };
  return { db: db as unknown as Db, exercise, versions, files };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.completion.mockResolvedValue({
    parsed: {
      summary: 'Bài nộp đã điền đủ các cột theo mẫu.',
      checklist: [{ label: 'Bằng chứng ủng hộ', status: 'completed', note: '' }],
      observations: ['Có dữ liệu ở cả hai phía bằng chứng.'],
      nextStepQuestions: ['Suy nghĩ tự động này dựa trên điều gì?'],
      guidanceIds: ['homework-review'],
    },
  });
});

describe('worksheet review draft service', () => {
  it('reads structured worksheet answers using the assigned field labels', async () => {
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({
            worksheetRows: [{ fieldId: 'situation', value: 'Tôi nhận phản hồi từ quản lý.' }],
          }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.status).toBe('ready');
    const prompt = JSON.parse(mocks.completion.mock.calls[0]![0][1].content);
    expect(prompt.submission.text).toContain('Tình huống');
    expect(prompt.submission.text).toContain('Tôi nhận phản hồi từ quản lý.');
  });
  it('does not send an empty worksheet to the model', async () => {
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ worksheetRows: [{ fieldId: 'situation', value: '  ' }] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.status).toBe('insufficient_content');
    expect(mocks.completion).not.toHaveBeenCalled();
  });

  it('produces a draft bound to the requested submission version', async () => {
    const { db } = dbWith({
      versions: [
        {
          id: 'v2',
          exerciseId: 'ex-1',
          version: 2,
          answer: JSON.stringify({
            text: 'Suy nghĩ tự động: Tôi thất bại.',
            attachments: [],
          }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'bản cũ', attachments: [] }),
          review: null,
          submittedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.draft?.summary).toContain('7 cột');
    expect(result.version).toBe(1);
    expect(result.draft).not.toHaveProperty('score');
    const prompt = JSON.parse(mocks.completion.mock.calls[0]![0][1].content);
    expect(prompt.submission.text).toContain('bản cũ');
    expect(prompt.submission.text).not.toContain('Tôi thất bại');
  });

  it('never calls the model when no guidance source matches the worksheet', async () => {
    const { db } = dbWith({
      // Không có mô tả, không có snapshot → không xác định được đây là bài
      // tập về nhà → không có hướng dẫn có nguồn để đối chiếu.
      exercise: { description: null, title: 'Bài tập không rõ nguồn', worksheetSnapshot: null },
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'nội dung', attachments: [] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.status).toBe('insufficient_guidance');
    expect(result.draft).toBeNull();
    expect(mocks.completion).not.toHaveBeenCalled();
  });

  it('reports attachments whose text could not be extracted instead of guessing', async () => {
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({
            text: '',
            attachments: [{ id: 'f1' }],
          }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      files: [{ id: 'f1', name: 'worksheet.pdf', mime: 'application/pdf', size: 2048 }],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.status).toBe('insufficient_content');
    expect(result.unreadableAttachments.map((file) => file.id)).toEqual(['f1']);
    expect(result.draft).toBeNull();
    expect(mocks.completion).not.toHaveBeenCalled();
  });

  it('rejects a therapist who does not own the assignment', async () => {
    const { db } = dbWith({ exercise: { counselorId: 'other-therapist' } });
    await expect(
      new WorksheetReviewService(db).draft({
        actor: therapist,
        exerciseId: 'ex-1',
        version: 1,
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(mocks.completion).not.toHaveBeenCalled();
  });

  it('rejects a client requesting an AI review', async () => {
    const { db } = dbWith({ exercise: { counselorId: 't1' } });
    await expect(
      new WorksheetReviewService(db).draft({
        actor: { id: 'c1', role: 'client' },
        exerciseId: 'ex-1',
        version: 1,
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(mocks.completion).not.toHaveBeenCalled();
  });

  it('rejects a draft request for a version that no longer exists', async () => {
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'nội dung', attachments: [] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    await expect(
      new WorksheetReviewService(db).draft({
        actor: therapist,
        exerciseId: 'ex-1',
        version: 99,
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(mocks.completion).not.toHaveBeenCalled();
  });

  it('marks the result as a draft that a therapist must confirm', async () => {
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'nội dung bài', attachments: [] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.draft).not.toBeNull();
    expect(result.published).toBe(false);
    expect(result.status).toBe('ready');
  });

  it('rejects model output that invents a numeric grade', async () => {
    mocks.completion.mockResolvedValueOnce({
      parsed: {
        summary: 'Tốt',
        checklist: [],
        observations: [],
        nextStepQuestions: [],
        guidanceIds: ['homework-review'],
        score: 90,
      },
    });
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'nội dung bài', attachments: [] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.status).toBe('unavailable');
    expect(result.draft).toBeNull();
  });

  it('rejects model output that cites guidance outside the provided sources', async () => {
    mocks.completion.mockResolvedValueOnce({
      parsed: {
        summary: 'Tốt',
        checklist: [],
        observations: [],
        nextStepQuestions: [],
        guidanceIds: ['not-provided'],
      },
    });
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'nội dung bài', attachments: [] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.status).toBe('unavailable');
    expect(result.draft).toBeNull();
  });

  it('maps a provider failure to an explicit unavailable state without throwing', async () => {
    mocks.completion.mockRejectedValueOnce(new Error('provider down'));
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'nội dung bài', attachments: [] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const result = await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect(result.status).toBe('unavailable');
    expect(result.draft).toBeNull();
  });

  it('never mutates the exercise status or publishes a review', async () => {
    const { db } = dbWith({
      versions: [
        {
          id: 'v1',
          exerciseId: 'ex-1',
          version: 1,
          answer: JSON.stringify({ text: 'nội dung bài', attachments: [] }),
          review: null,
          submittedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    });
    const dbWithUpdate = db as unknown as { update: unknown };
    expect(dbWithUpdate.update).toBeUndefined();
    await new WorksheetReviewService(db).draft({
      actor: therapist,
      exerciseId: 'ex-1',
      version: 1,
    });
    expect((db as unknown as { update?: unknown }).update).toBeUndefined();
  });
});
