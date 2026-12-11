/**
 * Bài tập dạng worksheet có cấu trúc — schema giao bài + validate bài nộp.
 *
 * ## Vì sao module riêng (không sửa `submissionPolicy.ts`)
 *
 * `submissionPolicy.ts` thuộc agent AI khác và hiện **chỉ** chấp nhận tệp:
 * `submissionSchema` bắt buộc `attachments.length > 0`. Yêu cầu mới là bệnh
 * nhân điền worksheet theo bảng (Thought Record 7 cột, ABC…) rồi nộp — mà
 * không nhất thiết có tệp. Module này sở hữu phần "giao worksheet" mà không
 * đụng tới file của agent khác:
 *
 * 1. `worksheetSnapshotSchema` — ảnh chụp schema handout tại thời điểm giao.
 * 2. `worksheetSubmissionSchema` — phần trả lời có cấu trúc.
 * 3. `validateWorksheetRows` — kiểm tra câu trả lời theo đúng snapshot.
 *
 * ## Provenance: ảnh chụp thay vì khớp theo tiêu đề
 *
 * Bài tập phải truy được về đúng worksheet trong giáo trình. Khớp theo `title`
 * là giòn: hai worksheet trùng tên, hoặc tham vấn viên sửa tiêu đề trong
 * catalog → bài nộp cũ rơi vào schema khác. Vì vậy bài giao **lưu kèm**
 * snapshot (schema + `handoutId` + `source` + `catalogVersion`) trong cột
 * `exercises.worksheet_snapshot`. Bài nộp validate theo snapshot đó, nên
 * catalog sửa sau này không làm hỏng bài đang chạy.
 *
 * ## Không chấm điểm tự động
 *
 * Provider Guide (Module 10: Homework) nói rõ bài tập "không phải để tìm đáp
 * án đúng" — chấm bài là để xác định khía cạnh kỹ năng cần xem lại. Module này
 * vì vậy **không** sinh rubric, **không** sinh điểm. Chấm điểm vẫn là thẩm
 * quyền của tham vấn viên qua rubric đã cấu hình ở `exercises.routes.ts`.
 */
import { z } from 'zod';

import {
  cloneWorksheetLayout,
  parseWorksheetLayout,
  worksheetCellStyleSchema,
  worksheetLayoutSchema,
  type WorksheetLayout,
} from './worksheetLayout.js';

/** Số field tối đa trong một worksheet — chặn payload phình to.
 * 200 đủ cho bảng giáo trình lớn nhất (Mood Monitoring 105 ô = 15 khung giờ × 7 ngày). */
export const MAX_WORKSHEET_FIELDS = 200;

/** Số dòng trả lời tối đa — mỗi field một dòng. */
export const MAX_WORKSHEET_ROWS = 200;

/** Độ dài tối đa của một ô trả lời (ký tự). */
export const MAX_WORKSHEET_CELL_LENGTH = 20_000;

/** Loại ô trả lời được hỗ trợ trong worksheet có cấu trúc. */
export const WORKSHEET_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'select',
  'radio',
  'checkbox',
  'multiselect',
] as const;

export type WorksheetFieldType = (typeof WORKSHEET_FIELD_TYPES)[number];

/**
 * Một ô của worksheet.
 *
 * `id` là khoá ổn định — dùng `fieldId` trong bài nộp để trỏ tới ô này.
 */
export const worksheetFieldSchema = z
  .object({
    id: z.string().min(1).max(100),
    label: z.string().min(1).max(500),
    type: z.enum(WORKSHEET_FIELD_TYPES),
    required: z.boolean().optional(),
    options: z.array(z.string().max(500)).max(200).optional(),
    placeholder: z.string().max(500).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    /**
     * Định dạng của ô khi bệnh nhân điền (đậm, cỡ chữ, màu nền, căn ngang…).
     * Tham vấn viên chỉnh ngay trên bảng lúc giao bài — như "Format Cells"
     * của Excel — để tờ bài tập in ra giống tài liệu giấy của giáo trình.
     */
    style: worksheetCellStyleSchema.optional(),
  })
  .strict();

export type WorksheetField = z.infer<typeof worksheetFieldSchema>;

/**
 * Ảnh chụp worksheet tại thời điểm giao bài.
 *
 * `source` giữ trích dẫn từ giáo trình (vd "Provider Guide p.145, 147") để
 * tham vấn viên và người kiểm duyệt truy nguồn — không suy ra từ tiêu đề.
 */
export const worksheetSnapshotSchema = z
  .object({
    handoutId: z.string().min(1).max(64),
    title: z.string().min(1).max(500),
    category: z.string().max(100).nullable().optional(),
    duration: z.string().max(100).nullable().optional(),
    source: z.string().max(500).nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    catalogVersion: z.number().int().min(1).max(1_000_000).optional(),
    fields: z.array(worksheetFieldSchema).max(MAX_WORKSHEET_FIELDS).default([]),
    /**
     * Cách bày các field thành bảng (tuỳ chọn). `null`/thiếu → form dọc như cũ.
     * Mọi id trong layout phải trỏ tới một field ở trên (kiểm ở `superRefine`).
     */
    layout: worksheetLayoutSchema.nullable().optional(),
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    if (snapshot.layout == null) return;
    try {
      parseWorksheetLayout(
        snapshot.layout,
        snapshot.fields.map((field) => field.id),
      );
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        path: ['layout'],
        message: error instanceof Error ? error.message : 'Layout worksheet không hợp lệ.',
      });
    }
  });

export type WorksheetSnapshot = z.infer<typeof worksheetSnapshotSchema>;

/**
 * Một dòng trả lời.
 *
 * `value` là **chuỗi** kể cả với field `number` — validate số lúc nghiệp vụ
 * (`validateWorksheetRows`) để báo lỗi theo nhãn hiển thị của ô, thay vì trả
 * lỗi schema kỹ thuật khó hiểu cho người dùng.
 */
export const worksheetRowSchema = z
  .object({
    fieldId: z.string().min(1).max(100),
    value: z.string().max(MAX_WORKSHEET_CELL_LENGTH),
  })
  .strict();

export type WorksheetRow = z.infer<typeof worksheetRowSchema>;

/**
 * Phần trả lời có cấu trúc của một bài nộp.
 *
 * `worksheetRows` là **một trong hai** dạng bài nộp hợp lệ (dạng kia là tệp).
 * Module này chỉ định nghĩa cấu trúc; quyết định "tệp hay worksheet" thuộc
 * route (`exercises.routes.ts` / `submissionReview.routes.ts`).
 */
export const worksheetSubmissionSchema = z
  .object({
    worksheetRows: z.array(worksheetRowSchema).max(MAX_WORKSHEET_ROWS),
  })
  .refine(
    (submission) =>
      new Set(submission.worksheetRows.map((row) => row.fieldId)).size ===
      submission.worksheetRows.length,
    { error: 'Mỗi ô của worksheet chỉ được nộp một lần.' },
  );

export type WorksheetSubmission = z.infer<typeof worksheetSubmissionSchema>;

/**
 * Handout trong catalog mà ta dựng snapshot từ.
 *
 * Lưu ý `fields` của seed dùng `key` (không phải `id`) — `buildWorksheetSnapshot`
 * chuẩn hoá cả hai về `id`.
 */
export interface WorksheetCatalogEntry {
  id: string;
  title: string;
  category?: string | null;
  duration?: string | null;
  source?: string | null;
  description?: string | null;
  fields?: unknown;
  /** Layout bảng do catalog gửi kèm (dạng `{ type: 'table', tables }` hoặc cũ). */
  layout?: unknown;
  version?: number | null;
}

/**
 * Dựng snapshot từ một handout trong catalog.
 *
 * Field không có khoá (`id`/`key`) bị **loại bỏ** thay vì giữ lại — một field
 * không có khoá thì không thể trỏ tới khi bệnh nhân nộp, nên giữ nó chỉ tạo
 * form vô dụng.
 */
export function buildWorksheetSnapshot(entry: WorksheetCatalogEntry): WorksheetSnapshot {
  const fields = normalizeFields(entry.fields);
  return worksheetSnapshotSchema.parse({
    handoutId: entry.id,
    title: entry.title,
    category: entry.category ?? null,
    duration: entry.duration ?? null,
    source: entry.source ?? null,
    description: entry.description ?? null,
    catalogVersion: entry.version ?? undefined,
    fields,
    layout: normalizeLayout(
      entry.layout,
      fields.map((field) => field.id),
    ),
  });
}

/**
 * Cột `ntext` → snapshot. Trả `null` khi thiếu / rỗng / JSON hỏng.
 *
 * Nuốt lỗi parse thay vì ném: một bài giao có snapshot hỏng không được làm
 * sập endpoint danh sách bài tập cho toàn bộ bệnh nhân.
 */
export function parseWorksheetSnapshot(raw: string | null | undefined): WorksheetSnapshot | null {
  if (raw == null || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = worksheetSnapshotSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** Kết quả validate bài nộp. */
export interface WorksheetValidationResult {
  valid: boolean;
  /** Thông báo tiếng Việt, một dòng mỗi lỗi, theo nhãn hiển thị của ô. */
  errors: string[];
}

/**
 * Kiểm tra câu trả lời theo snapshot.
 *
 * @param snapshot - schema lúc giao bài. `null` → không có worksheet để
 *   validate (bài nộp tệp thuần) → trả `valid: false` kèm giải thích.
 * @param submission - `{ worksheetRows }`.
 */
export function validateWorksheetRows(
  snapshot: WorksheetSnapshot | null,
  submission: unknown,
): WorksheetValidationResult {
  if (!snapshot) {
    return {
      valid: false,
      errors: ['Bài tập này không có worksheet có cấu trúc để kiểm tra.'],
    };
  }

  const parsed = worksheetSubmissionSchema.safeParse(submission);
  if (!parsed.success) {
    return { valid: false, errors: ['Câu trả lời worksheet không đúng định dạng.'] };
  }

  const errors: string[] = [];
  const rowsByFieldId = new Map<string, string>();
  for (const row of parsed.data.worksheetRows) {
    rowsByFieldId.set(row.fieldId, row.value);
  }

  for (const field of snapshot.fields) {
    const raw = rowsByFieldId.get(field.id);
    const filled = raw != null && raw.trim() !== '';

    if (!filled) {
      if (field.required) errors.push(`Thiếu trả lời: ${field.label}`);
      continue;
    }

    const value = raw;

    if (field.type === 'number') {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) {
        errors.push(`${field.label}: cần nhập một số.`);
        continue;
      }
      if (field.min != null && numeric < field.min) {
        errors.push(`${field.label}: giá trị nhỏ nhất là ${field.min}.`);
        continue;
      }
      if (field.max != null && numeric > field.max) {
        errors.push(`${field.label}: giá trị lớn nhất là ${field.max}.`);
        continue;
      }
    }

    if (
      (field.type === 'select' || field.type === 'radio') &&
      field.options?.length &&
      !field.options.includes(value)
    ) {
      errors.push(`${field.label}: giá trị không thuộc danh sách cho phép.`);
      continue;
    }
  }

  // Ô trả lời không nằm trong snapshot → dữ liệu lạ, không phải lỗi người dùng.
  for (const row of parsed.data.worksheetRows) {
    if (!snapshot.fields.some((field) => field.id === row.fieldId)) {
      errors.push(`Câu trả lời không thuộc worksheet: ${row.fieldId}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Chuẩn hoá `fields` của handout về dạng `worksheetFieldSchema`.
 *
 * `fields` trong DB là `ntext` (JSON string) hoặc đã parse thành mảng.
 * Field không hợp lệ bị loại — không làm hỏng cả snapshot.
 */
function normalizeFields(raw: unknown): WorksheetField[] {
  const list = toArray(raw);
  const out: WorksheetField[] = [];
  for (const item of list) {
    const parsed = worksheetFieldSchema.safeParse(normalizeField(item));
    if (parsed.success) out.push(parsed.data);
  }
  return out.slice(0, MAX_WORKSHEET_FIELDS);
}

/**
 * Chuẩn hoá 1 field: `key` → `id`, ép kiểu các tuỳ chọn về dạng chuỗi.
 */
function normalizeField(item: unknown): unknown {
  if (!item || typeof item !== 'object') return item;
  const source = item as Record<string, unknown>;
  const id = typeof source.id === 'string' && source.id ? source.id : source.key;
  const options = Array.isArray(source.options)
    ? source.options.map((option) => (typeof option === 'string' ? option : String(option)))
    : undefined;
  return {
    id,
    label: source.label,
    type: source.type,
    required: source.required,
    options,
    placeholder: source.placeholder,
    min: source.min,
    max: source.max,
    style: source.style,
  };
}

function toArray(raw: unknown): unknown[] {
  if (raw == null || raw === '') return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed: unknown = JSON.parse(raw as string);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Layout của catalog → bản sao độc lập.
 *
 * Hỏng/không có → `null`: layout không hợp lệ không được làm bài giao thất bại
 * (form vẫn dùng được ở dạng dọc), và snapshot phải là bản sao để sửa catalog
 * sau này không làm đổi bài đã giao.
 */
function normalizeLayout(raw: unknown, fieldIds: readonly string[]): WorksheetLayout | null {
  if (raw == null || raw === '') return null;
  try {
    const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const layout = worksheetLayoutSchema.parse(assignLegacyColumnIds(value, fieldIds));
    return cloneWorksheetLayout(layout);
  } catch {
    return null;
  }
}

/**
 * Dạng cũ `{ columns: ['A', 'B'] }` không mang id. Cột cũ xếp theo đúng thứ tự
 * field của handout, nên gán id theo vị trí — chỉ khi cả mảng đều thiếu id.
 */
function assignLegacyColumnIds(raw: unknown, fieldIds: readonly string[]): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  if ('tables' in record || !Array.isArray(record['columns'])) return raw;
  const columns = record['columns'] as unknown[];
  if (columns.some((column) => column && typeof column === 'object' && 'id' in column)) return raw;

  return {
    ...record,
    columns: columns.map((column, index) => {
      const label =
        typeof column === 'string'
          ? column
          : column && typeof column === 'object' && typeof (column as { label?: unknown }).label === 'string'
            ? (column as { label: string }).label
            : `Cột ${index + 1}`;
      return { id: fieldIds[index] ?? `column-${index + 1}`, label };
    }),
  };
}
