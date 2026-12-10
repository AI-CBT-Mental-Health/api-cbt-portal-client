/**
 * Cột `handout_definitions.fields` — envelope `{ fields, layout }`.
 *
 * ## Vì sao envelope thay vì thêm cột
 *
 * Layout bảng đi kèm danh sách ô của handout, và cả hai luôn đọc/ghi cùng
 * nhau. Cột `fields` đã là `ntext` JSON, nên giữ envelope trong cùng chuỗi
 * tránh migration cho dữ liệu vốn đã linh hoạt:
 *
 * - Dữ liệu cũ: mảng thuần `[{ id, label, type }]` → đọc ra `fields`, layout
 *   `null`. Ghi lại khi không có layout vẫn giữ mảng thuần, nên client cũ
 *   không thấy gì thay đổi.
 * - Dữ liệu mới: `{ fields: [...], layout: { type: 'table', tables: [...] } }`.
 *
 * Reader chấp nhận **cả hai**, nên không cần backfill và không có thời điểm
 * "nửa cũ nửa mới" bị đọc sai.
 *
 * ## Hỏng dữ liệu → `null`, không ném
 *
 * Giống `HandoutCatalogService.toRecord`: một row hỏng không được làm sập
 * danh sách handout cho mọi tham vấn viên.
 */
import type { WorksheetLayout } from '../../exercises/domain/worksheetLayout.js';

/** Dữ liệu đã parse từ cột `fields`. */
export interface HandoutFieldsPayload {
  fields: unknown[] | null;
  layout: WorksheetLayout | null;
}

/** Chuỗi rỗng / NULL / JSON hỏng đều trả `{ fields: null, layout: null }`. */
export function parseHandoutFields(raw: string | null | undefined): HandoutFieldsPayload {
  if (raw == null || raw === '') return { fields: null, layout: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return { fields: parsed, layout: null };
    if (!parsed || typeof parsed !== 'object') return { fields: null, layout: null };
    const record = parsed as { fields?: unknown; layout?: unknown };
    return {
      fields: Array.isArray(record.fields) ? record.fields : null,
      layout: (record.layout as WorksheetLayout | null | undefined) ?? null,
    };
  } catch {
    return { fields: null, layout: null };
  }
}

/**
 * Encode để ghi DB.
 *
 * Không có layout → mảng thuần (tương thích client cũ). Có layout → envelope.
 * Cả hai đều `null` khi không có dữ liệu, khớp cách service cũ lưu NULL.
 */
export function serializeHandoutFields(
  fields: unknown[] | null | undefined,
  layout: WorksheetLayout | null | undefined,
): string | null {
  if (layout) return JSON.stringify({ fields: fields ?? [], layout });
  if (!fields) return null;
  // Mảng rỗng vẫn là chuỗi "[]" như bản cũ (`[]` truthy trong JS) để client
  // cũ không phân biệt được NULL với "không có ô nào".
  return JSON.stringify(fields);
}
