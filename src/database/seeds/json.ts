/**
 * Helper chung cho script seed — thay thế `simple-json` của TypeORM.
 *
 * TypeORM tự serialize/deserialize cột kiểu `simple-json` (thực chất là
 * `nvarchar`/`ntext` lưu JSON string). Drizzle không có codec cho MSSQL nên
 * ta phải `JSON.stringify` khi ghi và `JSON.parse` khi đọc.
 *
 * Hàm parse **không throw** — JSON hỏng trong DB không được làm sập cả
 * script seed. Trả `null` để phân biệt "không có dữ liệu" với "mảng rỗng".
 */

/** Ghi: `null`/`undefined` → `null` (NULL), còn lại → JSON string. */
export function encodeJson(value: unknown): string | null {
  if (value == null) return null;
  return JSON.stringify(value);
}

/** Đọc: JSON hỏng hoặc không phải mảng → `[]`. */
export function decodeJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** Đọc: JSON hỏng → `null` (đúng ngữ nghĩa "cột NULL"). */
export function decodeJson<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}