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
const labelSchema = z.string().max(500);

/** Cỡ chữ nhỏ nhất / lớn nhất của một ô (px) — chặn giá trị vô lý từ client. */
export const MIN_CELL_FONT_SIZE = 8;
export const MAX_CELL_FONT_SIZE = 32;

/** Màu của ô: chỉ nhận `#rrggbb` để không có `url()`, `var()` hay CSS injection. */
const cellColorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, { error: 'Màu ô phải ở dạng #rrggbb.' });

/**
 * Định dạng của một ô — tập con của "Format Cells" trong Excel.
 *
 * Chỉ những thuộc tính có ý nghĩa với tờ bài tập giấy: đậm/nghiêng/gạch chân/
 * gạch ngang, căn ngang, cỡ chữ, màu chữ, màu nền. Không line-height, không
 * tuỳ ý CSS: snapshot được lưu và render lại ở nhiều nơi (form bệnh nhân, bản
 * duyệt bài nộp), nên mọi giá trị phải nằm trong danh sách đóng.
 */
export const worksheetCellStyleSchema = z
  .object({
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    fontSize: z.number().int().min(MIN_CELL_FONT_SIZE).max(MAX_CELL_FONT_SIZE).optional(),
    color: cellColorSchema.optional(),
    background: cellColorSchema.optional(),
  })
  .strict();

export type WorksheetCellStyle = z.infer<typeof worksheetCellStyleSchema>;

/** Bề rộng cột (px) — chặn giá trị vô lý từ client. */
export const MIN_TABLE_COLUMN_WIDTH = 32;
export const MAX_TABLE_COLUMN_WIDTH = 900;

/** Chiều cao dòng (px). */
export const MIN_TABLE_ROW_HEIGHT = 24;
export const MAX_TABLE_ROW_HEIGHT = 900;

/**
 * Một cột của bảng. `id` là khoá hiển thị của cột (không phải field).
 *
 * `width` là bề rộng **cố định** tham vấn viên kéo trên bảng (px). Thiếu
 * `width` thì cột chia đều theo nội dung như bảng thường — nên chỉ lưu khi
 * người dùng thật sự kéo, để layout in của sách không bị đóng băng kích thước.
 */
export const worksheetTableColumnSchema = z
  .object({
    id: idSchema,
    label: labelSchema,
    width: z.number().int().min(MIN_TABLE_COLUMN_WIDTH).max(MAX_TABLE_COLUMN_WIDTH).optional(),
  })
  .strict();

export type WorksheetTableColumn = z.infer<typeof worksheetTableColumnSchema>;

/** Độ dài tối đa của chữ in sẵn trong một ô. */
export const MAX_TABLE_CELL_TEXT = 500;

/**
 * Một ô của worksheet.
 *
 * `cells[i]` là field id của ô ở cột `i` — hoặc một trong hai dạng ô chỉ để
 * đọc:
 *  - `null`: ô trống hoàn toàn (không nhập, không chữ),
 *  - `{ text }`: chữ in sẵn của sách (VD lưới "Danh sách tâm trạng" in 6
 *    tâm trạng mỗi dòng), không phải ô nhập.
 *
 * `{ text, style? }` giữ định dạng của chữ in sẵn (căn giữa, in đậm, nền màu)
 * — tham vấn viên sửa được ngay trên bảng như Excel.
 *
 * Mảng phải **đúng bằng** số cột của bảng — lệch nghĩa là layout hỏng, không
 * phải layout linh hoạt.
 */
export const worksheetTableCellSchema = z.union([
  idSchema,
  z
    .object({
      /** `''` cho phép: ô chỉ có định dạng, chưa có chữ (Excel cũng vậy). */
      text: z.string().max(MAX_TABLE_CELL_TEXT),
      style: worksheetCellStyleSchema.optional(),
    })
    .strict()
    .refine((cell) => cell.text.trim() !== '' || cell.style != null, {
      error: 'Ô không có chữ thì phải có định dạng, hoặc là ô trống.',
    }),
]);

export type WorksheetTableCell = z.infer<typeof worksheetTableCellSchema>;

export const worksheetTableRowSchema = z
  .object({
    id: idSchema,
    label: labelSchema,
    /** Chiều cao cố định của dòng (px), giống `width` của cột. */
    height: z.number().int().min(MIN_TABLE_ROW_HEIGHT).max(MAX_TABLE_ROW_HEIGHT).optional(),
    cells: z.array(worksheetTableCellSchema.nullable()).max(MAX_TABLE_COLUMNS),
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
      // `cells[i]` là field riêng của ô (hàng i, cột i) — bảng nhiều dòng như
      // SOLVED hay Pros/Cons mỗi ô một field, nên cell không buộc phải bằng
      // id của cột. Cột chỉ là tiêu đề hiển thị; tham chiếu field được kiểm
      // ở `parseWorksheetLayout`.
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
  // Chỉ `cells` dạng chuỗi là tham chiếu field. Id của cột là tiêu đề hiển
  // thị — dữ liệu cũ dùng id cột trùng field, dữ liệu mới (bảng nhiều dòng)
  // dùng id cột riêng như `col-1`, nên không buộc cột phải có trong `fields`.
  // Ô `{ text }` là chữ in sẵn của sách, không phải tham chiếu.
  for (const table of layout.tables) {
    for (const row of table.rows) {
      for (const cell of row.cells) {
        if (typeof cell === 'string' && !known.has(cell)) unknownIds.add(cell);
      }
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
