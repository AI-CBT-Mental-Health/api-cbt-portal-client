/**
 * Cursor pagination — helper dùng chung cho các list API.
 *
 * ## VÌ SAO CURSOR, KHÔNG PHÂN TRANG (offset)
 *
 * Offset pagination (`?page=2&limit=50`) có 2 vấn đề:
 *  1. **Lệch dữ liệu khi có bản ghi mới** — bệnh nhân mới được thêm vào
 *     giữa lúc đang lật trang → 1 bản ghi bị nhảy 2 lần hoặc bị bỏ sót.
 *  2. **Chậm dần** — MSSQL phải `OFFSET n` nên càng xuống càng chậm.
 *
 * Cursor pagination (`?cursor=xxx`) luôn bắt đầu từ "row cuối của trang
 * trước" → không bao giờ lệch, và index vẫn dùng được.
 *
 * ## CURSOR CHỨA GÌ
 *
 * Cursor là **keyset** (khóa sắp xếp), không phải offset:
 *
 * ```json
 * {
 *   "value": "2026-10-25 08:30:00.1234567",
 *   "id": "al-123",
 *   "kind": "datetime",
 *   "scope": "alerts"
 * }
 * ```
 *
 * - `value` — giá trị của cột sort (vd `created_at`, `full_name`).
 * - `id` — khóa tie-breaker, dùng khi nhiều row có **cùng** giá trị sort
 *   (2 alert tạo trong cùng 1 mili-giây). Không có `id` thì 1 row có thể bị
 *   bỏ sót hoặc hiện 2 lần khi lật trang.
 * - `kind` — kiểu của `value` để so sánh đúng kiểu với cột DB.
 * - `scope` — tên endpoint, để cursor của endpoint khác không bị dùng nhầm.
 *
 * Cursor được encode base64url → an toàn để đưa vào query string.
 *
 * ## VÌ SAO `value` LÀ CHUỖI THÔ (không phải JS `Date`)
 *
 * Cột `datetime2(7)` lưu 7 chữ số phân số (100ns). Driver `mssql` trả về
 * JS `Date` → chỉ giữ **milli-giây** → `toISOString()` cắt mất phần
 * sub-millisecond. Nếu so sánh giá trị cắt cụt với giá trị đầy đủ trong DB
 * thì row có cùng milli-giây nhưng khác sub-ms sẽ bị **bỏ sót** vĩnh viễn.
 *
 * Vì vậy service phải select sort key dạng text thô
 * (`CONVERT(varchar(30), col, 121)`) và đưa chính chuỗi đó vào cursor.
 * Chuỗi đó parse lại thành `datetime2` là **chính xác tuyệt đối**.
 *
 * ## NULL TRONG CURSOR
 *
 * Với sort DESC trên MSSQL, các row có cột NULL nằm **cuối** cùng. Điều
 * kiện keyset DESC vì vậy phải có nhánh `IS NULL` — nếu không, các row NULL
 * không bao giờ được lấy (chúng là trạng thái mặc định của thread mới, chưa
 * có tin nhắn nào).
 *
 * @file core/http/cursor.ts
 */
import { and, gt, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { AnyColumn } from 'drizzle-orm';

/** Kiểu giá trị của cột sort mà cursor mang. */
export type CursorKind = 'datetime' | 'text';

/** Nội dung 1 cursor. */
export interface CursorPayload {
  /** Giá trị của cột sort của row cuối trang trước. `null` = đoạn NULL của DESC. */
  value: string | null;
  /** Khóa tie-breaker (id) của row cuối trang trước. */
  id: string;
  /** Kiểu của `value` — dùng để so sánh đúng kiểu với cột DB. */
  kind: CursorKind;
  /** Tên endpoint sinh cursor — chặn dùng nhầm cursor của endpoint khác. */
  scope: string;
}

/**
 * Biểu thức SQL lấy sort key dạng text thô (chính xác tuyệt đối).
 *
 * `datetime2(7)` → `varchar(30)` với style 121 = `yyyy-mm-dd hh:mi:ss.mmmmmm`.
 * Chuỗi này parse lại thành `datetime2` không mất độ chính xác.
 *
 * Chỉ dùng cho **cursor**, KHÔNG dùng trong `ORDER BY` — `ORDER BY` giữ
 * trên cột thật để index còn dùng được.
 */
export function datetimeSortKey(column: AnyColumn): SQL<string> {
  return sql<string>`CONVERT(varchar(30), ${column}, 121)`;
}

/** Encode cursor → chuỗi base64url an toàn cho query string. */
export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Chuỗi ngày giờ hợp lệ mà MSSQL parse được (không có múi giờ).
 *
 * Dùng để chặn cursor có `value` đúng kiểu nhưng sai nghĩa (ví dụ
 * `"not-a-real-date"`) — nếu không chặn, giá trị đó tới tầng DB và gây
 * lỗi 500 thay vì coi như trang đầu.
 */
const DATETIME_VALUE_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,7})?$/;

/**
 * Decode cursor từ query string.
 *
 * Trả `null` khi cursor thiếu, sai định dạng, sai `scope` hoặc `value` không
 * hợp lệ → caller coi như trang đầu. Không ném lỗi: cursor hỏng chỉ nên khiến
 * người dùng thấy trang đầu, không nên làm hỏng cả request.
 *
 * @param raw — chuỗi cursor từ query string
 * @param scope — tên endpoint hiện tại (cursor của endpoint khác → `null`)
 */
export function decodeCursor(
  raw: string | undefined | null,
  scope: string,
): CursorPayload | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { value, id, kind, scope: cursorScope } = parsed as {
      value?: unknown;
      id?: unknown;
      kind?: unknown;
      scope?: unknown;
    };
    if (typeof id !== 'string' || id.length === 0) return null;
    if (typeof cursorScope !== 'string' || cursorScope !== scope) return null;
    if (kind !== 'datetime' && kind !== 'text') return null;
    if (value !== null && typeof value !== 'string') return null;
    if (kind === 'datetime' && typeof value === 'string' && !DATETIME_VALUE_RE.test(value)) {
      return null;
    }
    return { value: value ?? null, id, kind, scope };
  } catch {
    return null;
  }
}

/**
 * So sánh cột sort với giá trị của cursor, đúng kiểu dữ liệu.
 *
 * Với `kind='datetime'`, giá trị được `CAST` về `datetime2(7)` → so sánh
 * chính xác tới 100ns, khớp đúng độ chính xác của cột DB.
 */
function compareColumn(
  column: AnyColumn,
  kind: CursorKind,
  operator: '<' | '>' | '=',
  value: string,
): SQL {
  if (kind === 'datetime') {
    return sql`${column} ${sql.raw(operator)} CAST(${value} AS datetime2(7))`;
  }
  return sql`${column} ${sql.raw(operator)} ${value}`;
}

/**
 * Điều kiện keyset cho trang kế tiếp.
 *
 * @param column — cột sort (vd `alerts.createdAt`)
 * @param direction — hướng sort (`asc` / `desc`)
 * @param idColumn — cột tie-breaker (thường là PK)
 * @param cursor — cursor đã decode (`null` = trang đầu → không lọc)
 * @returns điều kiện SQL, hoặc `undefined` nếu không có cursor
 */
export function cursorCondition(
  column: AnyColumn,
  direction: 'asc' | 'desc',
  idColumn: AnyColumn,
  cursor: CursorPayload | null,
): SQL | undefined {
  if (!cursor) return undefined;

  const isAsc = direction === 'asc';
  // `gt` cho ASC (lấy giá trị lớn hơn), `lt` cho DESC (lấy giá trị nhỏ hơn).
  const compare = isAsc ? gt : lt;

  if (cursor.value === null) {
    // Đoạn NULL: chỉ cần lọc theo khóa tie-breaker.
    return and(isNull(column), compare(idColumn, cursor.id));
  }

  const strict = compareColumn(column, cursor.kind, isAsc ? '>' : '<', cursor.value);
  const sameValue = compareColumn(column, cursor.kind, '=', cursor.value);

  if (!isAsc) {
    // DESC trên MSSQL đặt NULL **cuối** bảng. Điều kiện `column < value` bỏ
    // sót các row NULL (`NULL < x` → UNKNOWN), nên phải thêm nhánh `IS NULL`
    // để các row NULL vẫn bị lấy ở trang kế tiếp.
    return or(strict, isNull(column), and(sameValue, compare(idColumn, cursor.id)));
  }

  return or(strict, and(sameValue, compare(idColumn, cursor.id)));
}
