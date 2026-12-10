/**
 * Layout bảng của worksheet có cấu trúc.
 *
 * ## Vì sao layout nằm cạnh `fields` trong cùng cột JSON
 *
 * `fields` là danh sách ô phẳng (mỗi ô một `id`) — đủ để render form dọc.
 * Nhưng nhiều worksheet của giáo trình là **bảng** (Thought Record 7 cột,
 * ABC, bảng theo dõi khí sắc): bệnh nhân cần thấy cột/dòng đúng như tài liệu
 * giấy. Layout mô tả cách bày các ô đó thành bảng, còn dữ liệu trả lời vẫn
 * là các dòng `{ fieldId, value }` phẳng.
 *
 * `tables[].columns[].id` và `tables[].rows[].cells[]` đều trỏ tới **field id
 * phẳng duy nhất** trong `fields`. Vì vậy:
 *  - mỗi field chỉ thuộc đúng một cột (không render trùng),
 *  - bài nộp chỉ cần `fieldId`, không cần biết ô nằm ở bảng nào,
 *  - validate references là kiểm tra chéo giữa 2 phần của cùng snapshot.
 *
 * ## Tương thích dạng cũ
 *
 * Dữ liệu cũ có thể là `{ type: 'table', columns: [...], rows: [...] }`
 * (không có `tables`). Reader chuẩn hoá nó thành một bảng duy nhất với
 * `cells` toàn `null` — không suy đoán ô nào chứa field nào khi tài liệu cũ
 * không nói.
 */
import { z } from 'zod';

/** Số bảng tối đa trong một worksheet. */
export const MAX_WORKSHEET_TABLES = 10;

/** Số cột tối đa của một bảng. */
export const MAX_TABLE_COLUMNS = 20;

/** Số dòng tối đa của một bảng. */
export const MAX_TABLE_ROWS = 100;

const idSchema = z.string().min(1).max(100);
const labelSchema = z.string().min(1).max(500);

/** Một cột của bảng. `id` là field id phẳng trong `fields`. */
export const worksheetTableColumnSchema = z
  .object({
    id: idSchema,
    label: labelSchema,
  })
  .strict();

export type WorksheetTableColumn = z.infer<typeof worksheetTableColumnSchema>;

/**
 * Một dòng của bảng.
 *
 * `cells[i]` là field id của ô ở cột `i`, hoặc `null` (ô trống). Mảng phải
 * **đúng bằng** số cột của bảng — lệch nghĩa là layout hỏng, không phải layout
 * linh hoạt.
 */
export const worksheetTableRowSchema = z
  .object({
    id: idSchema,
    label: labelSchema,
    cells: z.array(idSchema.nullable()).max(MAX_TABLE_COLUMNS),
  })
  .strict();

export type WorksheetTableRow = z.infer<typeof worksheetTableRowSchema>;

/** Một bảng: tiêu đề + cột + dòng. */
export const worksheetTableSchema = z
  .object({
    id: idSchema,
    title: z.string().max(500).default(''),
    columns: z.array(worksheetTableColumnSchema).min(1).max(MAX_TABLE_COLUMNS),
    rows: z.array(worksheetTableRowSchema).max(MAX_TABLE_ROWS).default([]),
  })
  .strict()
  .superRefine((table, ctx) => {
    const columnIds = new Set<string>();
    table.columns.forEach((column, index) => {
      if (columnIds.has(column.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['columns', index, 'id'],
          message: `Trùng cột "${column.id}" trong bảng "${table.id}".`,
        });
      }
      columnIds.add(column.id);
    });

    const rowIds = new Set<string>();
    table.rows.forEach((row, index) => {
      if (rowIds.has(row.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rows', index, 'id'],
          message: `Trùng dòng "${row.id}" trong bảng "${table.id}".`,
        });
      }
      rowIds.add(row.id);

      if (row.cells.length !== table.columns.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['rows', index, 'cells'],
          message: `Dòng "${row.id}" phải có đúng ${table.columns.length} ô.`,
        });
        return;
      }
      // Ô ở vị trí i phải là field của cột i (hoặc null): `cells` xếp theo cột,
      // nên tham chiếu chéo cột là layout mơ hồ, không phải layout linh hoạt.
      row.cells.forEach((cell, cellIndex) => {
        const columnId = table.columns[cellIndex]?.id;
        if (cell !== null && cell !== columnId) {
          ctx.addIssue({
            code: 'custom',
            path: ['rows', index, 'cells', cellIndex],
            message: `Ô "${cell}" không khớp cột "${columnId}" của bảng "${table.id}".`,
          });
        }
      });
    });
  });

export type WorksheetTable = z.infer<typeof worksheetTableSchema>;

/**
 * Layout dạng chuẩn: `{ type: 'table', tables: [...] }`.
 *
 * Cũng đọc được dạng cũ `{ type: 'table', columns, rows }` và chuẩn hoá về
 * `tables` trước khi validate. `.strict()` ở từng object chặn khoá lạ (kể cả
 * `tables` lồng trong `tables`), nên layout không thể lồng vô hạn.
 */
export const worksheetLayoutSchema = z.preprocess(
  normalizeLegacyLayout,
  z
    .object({
      type: z.literal('table'),
      tables: z.array(worksheetTableSchema).min(1).max(MAX_WORKSHEET_TABLES),
    })
    .strict()
    .superRefine((layout, ctx) => {
      const tableIds = new Set<string>();
      const columnIds = new Set<string>();
      layout.tables.forEach((table, tableIndex) => {
        if (tableIds.has(table.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['tables', tableIndex, 'id'],
            message: `Trùng bảng "${table.id}".`,
          });
        }
        tableIds.add(table.id);

        table.columns.forEach((column, columnIndex) => {
          if (columnIds.has(column.id)) {
            ctx.addIssue({
              code: 'custom',
              path: ['tables', tableIndex, 'columns', columnIndex, 'id'],
              message: `Trùng ô "${column.id}" giữa các bảng.`,
            });
          }
          columnIds.add(column.id);
        });
      });
    }),
);

export type WorksheetLayout = z.infer<typeof worksheetLayoutSchema>;

/**
 * Chuẩn hoá layout cũ `{ columns, rows }` thành `{ tables: [ ... ] }`.
 *
 * Chỉ đổi khi `tables` **không** có mặt — layout mới giữ nguyên để schema
 * strict báo lỗi nếu nó sai, thay vì bị "sửa hộ".
 */
function normalizeLegacyLayout(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  if ('tables' in record) return record;
  if (!('columns' in record)) return record;

  const columns = toEntries(record['columns']).map((entry, index) => ({
    id: entry.id ?? `column-${index + 1}`,
    label: entry.label,
  }));
  const rows = toEntries(record['rows']).map((entry, index) => ({
    id: entry.id ?? `row-${index + 1}`,
    label: entry.label,
    cells: columns.map(() => null),
  }));

  return {
    type: record['type'] ?? 'table',
    tables: [
      {
        id: 'table-1',
        title: typeof record['title'] === 'string' ? record['title'] : '',
        columns,
        rows,
      },
    ],
  };
}

/** Cột/dòng cũ có thể là chuỗi hoặc `{ id, label }`. */
function toEntries(raw: unknown): Array<{ id?: string; label: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (typeof item === 'string') return [{ label: item }];
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    const label =
      typeof record['label'] === 'string'
        ? record['label']
        : typeof record['title'] === 'string'
          ? record['title']
          : typeof record['id'] === 'string'
            ? record['id']
            : '';
    if (!label) return [];
    return [
      {
        id: typeof record['id'] === 'string' && record['id'] ? record['id'] : undefined,
        label,
      },
    ];
  });
}

/**
 * Parse layout và kiểm tra chéo references với danh sách field id phẳng.
 *
 * @param raw - layout thô (từ snapshot hoặc body FE).
 * @param fieldIds - id các field trong snapshot; bỏ trống thì chỉ validate
 *   cấu trúc, không kiểm tra tham chiếu.
 * @throws ZodError khi layout sai hoặc trỏ tới field không có trong snapshot.
 */
export function parseWorksheetLayout(
  raw: unknown,
  fieldIds?: readonly string[],
): WorksheetLayout {
  const layout = worksheetLayoutSchema.parse(raw);
  if (!fieldIds) return layout;

  const known = new Set(fieldIds);
  const unknownIds = new Set<string>();
  for (const table of layout.tables) {
    for (const column of table.columns) if (!known.has(column.id)) unknownIds.add(column.id);
    for (const row of table.rows) {
      for (const cell of row.cells) if (cell !== null && !known.has(cell)) unknownIds.add(cell);
    }
  }
  if (unknownIds.size > 0) {
    throw new z.ZodError(
      [...unknownIds].map((id) => ({
        code: 'custom' as const,
        path: ['layout'],
        message: `Layout trỏ tới ô không có trong worksheet: "${id}".`,
      })),
    );
  }
  return layout;
}

/**
 * Bản sao độc lập của layout.
 *
 * Snapshot là dữ liệu bất biến: sau khi dựng, không ai được sửa nó qua tham
 * chiếu tới object nguồn (handout catalog, request body). Clone sâu để thay
 * đổi ở object gốc không làm đổi bài đã giao.
 */
export function cloneWorksheetLayout(layout: WorksheetLayout): WorksheetLayout {
  return structuredClone(layout);
}
