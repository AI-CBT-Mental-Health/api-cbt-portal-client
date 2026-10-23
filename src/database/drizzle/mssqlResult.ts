/**
 * Helper đọc số row bị ảnh hưởng từ kết quả query MSSQL.
 *
 * ## Vì sao cần helper riêng
 *
 * Driver `node-mssql` trả về `IResult` (không phải object phẳng):
 *
 * ```ts
 * interface IResult<T> {
 *   recordsets: ...;
 *   recordset: ...;
 *   rowsAffected: number[];   // ← mảng, 1 phần tử cho mỗi statement
 *   output: { [key: string]: any };
 * }
 * ```
 *
 * Ba điểm khác biệt so với TypeORM (`DeleteResult.affected` / `rowCount`):
 *
 * 1. **Tên** là `rowsAffected`, không phải `rowCount`.
 * 2. **Kiểu là mảng** `number[]` — `result.rowsAffected[0]` mới là số row.
 * 3. Cần gọi `.execute()` để nhận chính `IResult`; `await db.update(...)`
 *    trả `MsSqlQueryResult` đã được map, không có `rowsAffected`.
 *
 * ## Vì sao chấp nhận cả `rowCount`
 *
 * `withTx` / test double / driver khác có thể trả object phẳng kiểu
 * `{ rowCount: n }`. Giữ fallback để call-site không vỡ nếu đổi driver.
 * Nếu không khớp shape nào → trả `0` (fail-safe cho metric audit, không
 * ném lỗi vì số row bị ảnh hưởng chỉ dùng để ghi metadata audit).
 */
export function rowsAffected(result: unknown): number {
  if (typeof result !== 'object' || result === null) return 0;
  const r = result as { rowsAffected?: unknown; rowCount?: unknown };
  if (Array.isArray(r.rowsAffected)) {
    return r.rowsAffected.reduce<number>((sum, n) => sum + Number(n ?? 0), 0);
  }
  if (typeof r.rowsAffected === 'number') return r.rowsAffected;
  if (typeof r.rowCount === 'number') return r.rowCount;
  return 0;
}

/**
 * Lấy rows từ kết quả `db.execute(...)` (raw SQL).
 *
 * `db.execute(sql\`SELECT …\`)` trả nguyên `IResult` của driver `mssql` (không
 * qua mapper của Drizzle) nên rows nằm ở `result.recordset` — **không** phải
 * chính `result`. `recordset` có thể `undefined` khi statement không trả row
 * (INSERT/UPDATE/DDL) → trả mảng rỗng thay vì ném lỗi.
 *
 * Cột raw SQL trả về kiểu gốc MSSQL (`COUNT` → `number`, `AVG(CAST(… AS
 * FLOAT))` → `number`, `YEAR()` → `number`), nhưng để an toàn ta ép `T` kiểu
 * `unknown` rồi gọi lại `Number()` ở call-site.
 */
export function rawRows<T = Record<string, unknown>>(result: unknown): T[] {
  if (typeof result !== 'object' || result === null) return [];
  const r = result as { recordset?: unknown; recordsets?: unknown };
  if (Array.isArray(r.recordset)) return r.recordset as T[];
  if (Array.isArray(r.recordsets) && Array.isArray(r.recordsets[0])) {
    return r.recordsets[0] as T[];
  }
  return [];
}