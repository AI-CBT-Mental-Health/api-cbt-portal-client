/**
 * Contract cho bài tập dạng worksheet có cấu trúc (structured worksheet).
 *
 * ## Vì sao có module này
 *
 * `submissionPolicy.ts` (owned bởi agent AI khác) chỉ chấp nhận **tệp**:
 * `submissionSchema` bắt buộc `attachments.length > 0`. Yêu cầu mới là bệnh
 * nhân điền **worksheet có cấu trúc** (bảng Thought Record, ABC…) rồi nộp,
 * không phải chỉ tải tệp lên.
 *
 * Vì vậy ta tạo module **riêng** cho phần "giao worksheet" và **không** sửa
 * `submissionPolicy.ts`. Module này sở hữu:
 *
 * 1. `worksheetSnapshotSchema` — ảnh chụp (snapshot) schema của handout tại
 *    thời điểm giao bài. Snapshot ghi kèm **provenance** (id + nguồn + phiên
 *    bản) để bài nộp luôn truy được về đúng worksheet trong giáo trình, thay
 *    vì khớp theo `title` (tiêu đề có thể trùng / đổi).
 * 2. `worksheetSubmissionSchema` — phần trả lời có cấu trúc: mỗi dòng là
 *    `{ fieldId, value }`, validate theo đúng field trong snapshot.
 * 3. `buildWorksheetSnapshot` / `parseWorksheetSnapshot` — dựng & đọc snapshot
 *    từ cột `ntext`.
 *
 * ## Không chấm điểm tự động
 *
 * Provider Guide (Module 10: Homework) nói rõ bài tập "không phải để tìm
 * đáp án đúng" — việc chấm là để xác định khía cạnh kỹ năng cần xem lại.
 * Module này vì vậy **không** sinh rubric, **không** sinh điểm. Chấm điểm
 * vẫn là thẩm quyền của tham vấn viên qua rubric đã cấu hình.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_WORKSHEET_FIELDS,
  MAX_WORKSHEET_ROWS,
  buildWorksheetSnapshot,
  parseWorksheetSnapshot,
  validateWorksheetRows,
  worksheetSnapshotSchema,
  worksheetSubmissionSchema,
} from '../../src/modules/exercises/domain/worksheetAssignment.js';

/**
 * Schema handout lấy từ `handout_definitions.fields` (cột `ntext`).
 *
 * Lưu ý seed dùng `key` (không phải `id`) cho field — cả hai đều được chấp
 * nhận, `id` là canonical.
 */
const THOUGHT_RECORD_FIELDS = [
  { id: 'situation', label: '(1) Tình huống', type: 'textarea', required: true },
  { id: 'automaticThought', label: '(2) Suy nghĩ tự động', type: 'textarea', required: true },
  { id: 'emotion', label: '(3) Cảm xúc & Tâm trạng', type: 'textarea', required: true },
  {
    id: 'rateMoodNow',
    label: '(7) Đánh giá lại tâm trạng (0-100)',
    type: 'number',
    min: 0,
    max: 100,
    required: true,
  },
];

describe('worksheet snapshot provenance', () => {
  it('captures the handout identity, source reference and catalog version', () => {
    const snapshot = buildWorksheetSnapshot({
      id: 'thought-record-7col',
      title: 'Thought Record 7-cột (Challenging Thoughts)',
      category: 'cognitive',
      duration: '20-30 phút',
      source: 'Provider Guide p.145, 147',
      description: 'Bảng 7 cột đầy đủ.',
      fields: THOUGHT_RECORD_FIELDS,
      version: 3,
    });

    expect(snapshot.handoutId).toBe('thought-record-7col');
    expect(snapshot.source).toBe('Provider Guide p.145, 147');
    expect(snapshot.catalogVersion).toBe(3);
    expect(snapshot.title).toBe('Thought Record 7-cột (Challenging Thoughts)');
  });

  it('keeps every field of the handout so the client form matches the assignment', () => {
    const snapshot = buildWorksheetSnapshot({
      id: 'thought-record-7col',
      title: 'Thought Record 7-cột',
      category: 'cognitive',
      duration: null,
      source: null,
      description: null,
      fields: THOUGHT_RECORD_FIELDS,
      version: 1,
    });

    expect(snapshot.fields).toHaveLength(4);
    expect(snapshot.fields.map((f) => f.id)).toEqual([
      'situation',
      'automaticThought',
      'emotion',
      'rateMoodNow',
    ]);
    const rating = snapshot.fields.find((f) => f.id === 'rateMoodNow');
    expect(rating?.type).toBe('number');
    expect(rating?.min).toBe(0);
    expect(rating?.max).toBe(100);
    expect(rating?.required).toBe(true);
  });

  it('normalizes legacy handout fields that use `key` instead of `id`', () => {
    const snapshot = buildWorksheetSnapshot({
      id: 'abc-functional',
      title: 'ABC Functional Analysis',
      category: 'behavioral',
      duration: null,
      source: null,
      description: null,
      fields: [{ key: 'antecedent', label: 'Antecedent', type: 'textarea', required: true }],
      version: 1,
    });

    expect(snapshot.fields[0]?.id).toBe('antecedent');
    expect(snapshot.fields[0]?.required).toBe(true);
  });

  it('drops fields without a usable identifier instead of persisting a broken schema', () => {
    const snapshot = buildWorksheetSnapshot({
      id: 'broken',
      title: 'Broken',
      category: 'general',
      duration: null,
      source: null,
      description: null,
      fields: [
        { label: 'Không có id', type: 'textarea' },
        { id: 'ok', label: 'Có id', type: 'text' },
      ],
      version: 1,
    });

    expect(snapshot.fields.map((f) => f.id)).toEqual(['ok']);
  });

  it('rejects a snapshot without a handout identifier', () => {
    expect(
      worksheetSnapshotSchema.safeParse({
        handoutId: '',
        title: '',
        fields: [],
      }).success,
    ).toBe(false);
  });

  it('round-trips through the ntext column encoding', () => {
    const snapshot = buildWorksheetSnapshot({
      id: 'thought-record-7col',
      title: 'Thought Record 7-cột',
      category: 'cognitive',
      duration: null,
      source: 'Provider Guide p.145, 147',
      description: null,
      fields: THOUGHT_RECORD_FIELDS,
      version: 2,
    });

    const encoded = JSON.stringify(snapshot);
    const parsed = parseWorksheetSnapshot(encoded);
    expect(parsed).toEqual(snapshot);
  });

  it('returns null for a missing or corrupted snapshot instead of throwing', () => {
    expect(parseWorksheetSnapshot(null)).toBeNull();
    expect(parseWorksheetSnapshot('')).toBeNull();
    expect(parseWorksheetSnapshot('not json')).toBeNull();
    expect(parseWorksheetSnapshot('[]')).toBeNull();
  });
});

describe('worksheet structured submission', () => {
  it('accepts rows that match the snapshot fields', () => {
    const result = worksheetSubmissionSchema.safeParse({
      worksheetRows: [
        { fieldId: 'situation', value: 'Họp trễ 15 phút' },
        { fieldId: 'automaticThought', value: 'Mọi người chắc nghĩ tôi vô trách nhiệm' },
        { fieldId: 'emotion', value: 'Lo lắng 80/100' },
        { fieldId: 'rateMoodNow', value: '30' },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('accepts a structurally valid row whose field membership is checked later', () => {
    // Schema này không biết snapshot — việc "ô có thuộc worksheet không" do
    // `validateWorksheetRows` kiểm (xem describe 'worksheet row validation').
    const result = worksheetSubmissionSchema.safeParse({
      worksheetRows: [{ fieldId: 'not-in-snapshot', value: 'x' }],
    });
    expect(result.success).toBe(true);
  });

  it('rejects duplicate rows for the same field', () => {
    const result = worksheetSubmissionSchema.safeParse({
      worksheetRows: [
        { fieldId: 'situation', value: 'a' },
        { fieldId: 'situation', value: 'b' },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a row with a blank field identifier', () => {
    const result = worksheetSubmissionSchema.safeParse({
      worksheetRows: [{ fieldId: '', value: 'x' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a value longer than the allowed worksheet cell length', () => {
    const result = worksheetSubmissionSchema.safeParse({
      worksheetRows: [{ fieldId: 'situation', value: 'x'.repeat(20001) }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects more rows than the worksheet allows', () => {
    const rows = Array.from({ length: MAX_WORKSHEET_ROWS + 1 }, (_unused, index) => ({
      fieldId: `field-${index}`,
      value: 'x',
    }));
    const result = worksheetSubmissionSchema.safeParse({ worksheetRows: rows });
    expect(result.success).toBe(false);
  });
});

describe('worksheet row validation against the snapshot', () => {
  const snapshot = buildWorksheetSnapshot({
    id: 'thought-record-7col',
    title: 'Thought Record 7-cột',
    category: 'cognitive',
    duration: null,
    source: null,
    description: null,
    fields: THOUGHT_RECORD_FIELDS,
    version: 1,
  });

  it('reports no errors when every required field is answered', () => {
    const result = validateWorksheetRows(snapshot, {
      worksheetRows: [
        { fieldId: 'situation', value: 'Họp trễ' },
        { fieldId: 'automaticThought', value: 'Tôi vô trách nhiệm' },
        { fieldId: 'emotion', value: 'Lo lắng' },
        { fieldId: 'rateMoodNow', value: '30' },
      ],
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('reports the missing required fields by label', () => {
    const result = validateWorksheetRows(snapshot, { worksheetRows: [] });

    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(4);
    expect(result.errors.join(' ')).toContain('(1) Tình huống');
    expect(result.errors.join(' ')).toContain('(7) Đánh giá lại tâm trạng (0-100)');
  });

  it('treats a whitespace-only answer as missing', () => {
    const result = validateWorksheetRows(snapshot, {
      worksheetRows: [
        { fieldId: 'situation', value: '   ' },
        { fieldId: 'automaticThought', value: 'x' },
        { fieldId: 'emotion', value: 'x' },
        { fieldId: 'rateMoodNow', value: '30' },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('(1) Tình huống');
  });

  it('rejects a numeric field that falls outside the declared range', () => {
    const result = validateWorksheetRows(snapshot, {
      worksheetRows: [
        { fieldId: 'situation', value: 'x' },
        { fieldId: 'automaticThought', value: 'x' },
        { fieldId: 'emotion', value: 'x' },
        { fieldId: 'rateMoodNow', value: '150' },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('(7) Đánh giá lại tâm trạng (0-100)');
  });

  it('rejects a non numeric answer in a numeric field', () => {
    const result = validateWorksheetRows(snapshot, {
      worksheetRows: [
        { fieldId: 'situation', value: 'x' },
        { fieldId: 'automaticThought', value: 'x' },
        { fieldId: 'emotion', value: 'x' },
        { fieldId: 'rateMoodNow', value: 'không rõ' },
      ],
    });

    expect(result.valid).toBe(false);
  });

  it('rejects an answer for a field that is not part of the snapshot', () => {
    const result = validateWorksheetRows(snapshot, {
      worksheetRows: [{ fieldId: 'invented', value: 'x' }],
    });

    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('invented');
  });

  it('rejects an answer for a select field whose value is not an allowed option', () => {
    const selectSnapshot = buildWorksheetSnapshot({
      id: 'solved-problem-solving',
      title: 'SOLVED',
      category: 'problem-solving',
      duration: null,
      source: null,
      description: null,
      fields: [{ id: 'decide', label: 'D - Decide', type: 'select', options: ['YES', 'NO'], required: true }],
      version: 1,
    });

    const result = validateWorksheetRows(selectSnapshot, {
      worksheetRows: [{ fieldId: 'decide', value: 'MAYBE' }],
    });

    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('D - Decide');
  });

  it('does not require optional fields', () => {
    const optionalSnapshot = buildWorksheetSnapshot({
      id: 'optional',
      title: 'Optional',
      category: 'general',
      duration: null,
      source: null,
      description: null,
      fields: [
        { id: 'requiredOne', label: 'Bắt buộc', type: 'text', required: true },
        { id: 'optionalOne', label: 'Tuỳ chọn', type: 'text' },
      ],
      version: 1,
    });

    const result = validateWorksheetRows(optionalSnapshot, {
      worksheetRows: [{ fieldId: 'requiredOne', value: 'ok' }],
    });

    expect(result.valid).toBe(true);
  });

  it('returns a not-assigned result when there is no snapshot to validate against', () => {
    const result = validateWorksheetRows(null, { worksheetRows: [{ fieldId: 'x', value: 'y' }] });
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
