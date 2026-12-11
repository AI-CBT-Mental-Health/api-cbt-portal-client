/**
 * Contract cho layout bảng của worksheet (backend).
 *
 * FE gửi layout dạng `{ type: 'table', tables: [...] }` với field id phẳng,
 * duy nhất. Dữ liệu cũ vẫn có thể là `{ type: 'table', columns, rows }` nên
 * reader phải chuẩn hoá được cả hai mà không làm hỏng snapshot đã lưu.
 */
import { describe, expect, it } from 'vitest';

import {
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  MAX_WORKSHEET_TABLES,
  cloneWorksheetLayout,
  parseWorksheetLayout,
  worksheetLayoutSchema,
} from '../../src/modules/exercises/domain/worksheetLayout.js';
import {
  parseHandoutFields,
  serializeHandoutFields,
} from '../../src/modules/handout-catalog/domain/handoutFields.js';

const FIELDS = ['situation', 'thought', 'emotion', 'mood'];

const tablesLayout = {
  type: 'table' as const,
  tables: [
    {
      id: 'table-1',
      title: 'Bản ghi suy nghĩ',
      columns: [
        { id: 'situation', label: 'Tình huống' },
        { id: 'thought', label: 'Suy nghĩ' },
      ],
      rows: [
        { id: 'row-1', label: 'Dòng 1', cells: ['situation', 'thought'] },
        { id: 'row-2', label: 'Dòng 2', cells: [null, 'thought'] },
      ],
    },
  ],
};

describe('worksheet layout schema', () => {
  it('accepts the flat tables layout the FE sends', () => {
    const parsed = worksheetLayoutSchema.parse(tablesLayout);
    expect(parsed).toEqual(tablesLayout);
  });

  it('normalizes the legacy columns/rows layout into one table', () => {
    const parsed = worksheetLayoutSchema.parse({
      type: 'table',
      columns: ['Thời gian', 'Hoạt động'],
      rows: ['06:00', '07:00'],
    });

    expect(parsed.tables).toHaveLength(1);
    expect(parsed.tables[0]?.columns.map((column) => column.label)).toEqual([
      'Thời gian',
      'Hoạt động',
    ]);
    expect(parsed.tables[0]?.rows.map((row) => row.label)).toEqual(['06:00', '07:00']);
    expect(parsed.tables[0]?.rows[0]?.cells).toEqual([null, null]);
  });

  it('keeps object columns and rows from the legacy form', () => {
    const parsed = worksheetLayoutSchema.parse({
      type: 'table',
      columns: [{ id: 'situation', label: 'Tình huống' }],
      rows: [{ id: 'row-1', label: 'Dòng 1' }],
    });

    expect(parsed.tables[0]?.columns[0]).toEqual({ id: 'situation', label: 'Tình huống' });
    expect(parsed.tables[0]?.rows[0]).toMatchObject({ id: 'row-1', label: 'Dòng 1', cells: [null] });
  });

  it('rejects a row whose cells do not align with the columns', () => {
    const result = worksheetLayoutSchema.safeParse({
      ...tablesLayout,
      tables: [
        {
          ...tablesLayout.tables[0],
          rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['situation'] }],
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects duplicate table, column and row ids', () => {
    const duplicateTable = worksheetLayoutSchema.safeParse({
      type: 'table',
      tables: [tablesLayout.tables[0], tablesLayout.tables[0]],
    });
    expect(duplicateTable.success).toBe(false);

    const duplicateColumn = worksheetLayoutSchema.safeParse({
      ...tablesLayout,
      tables: [
        {
          ...tablesLayout.tables[0],
          columns: [
            { id: 'situation', label: 'A' },
            { id: 'situation', label: 'B' },
          ],
          rows: [],
        },
      ],
    });
    expect(duplicateColumn.success).toBe(false);

    const duplicateRow = worksheetLayoutSchema.safeParse({
      ...tablesLayout,
      tables: [
        {
          ...tablesLayout.tables[0],
          rows: [
            { id: 'row-1', label: 'A', cells: [null, null] },
            { id: 'row-1', label: 'B', cells: [null, null] },
          ],
        },
      ],
    });
    expect(duplicateRow.success).toBe(false);
  });

  it('accepts per-cell fields that differ from the column id (multi-row book tables)', () => {
    // Bảng nhiều dòng của giáo trình (SOLVED, Pros/Cons): mỗi ô một field
    // riêng, cột chỉ là tiêu đề hiển thị — cell không buộc phải bằng id cột.
    const result = worksheetLayoutSchema.safeParse({
      type: 'table',
      tables: [
        {
          id: 'table-1',
          title: 'SOLVED',
          columns: [
            { id: 'col-1', label: 'Ưu điểm' },
            { id: 'col-2', label: 'Nhược điểm' },
          ],
          rows: [
            { id: 'row-1', label: '1.', cells: ['pros-1', 'cons-1'] },
            { id: 'row-2', label: '2.', cells: [null, 'cons-2'] },
          ],
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(() =>
      parseWorksheetLayout(result.data, ['pros-1', 'cons-1', 'cons-2']),
    ).not.toThrow();
  });

  it('rejects references to field ids that are not in the snapshot', () => {
    expect(() => parseWorksheetLayout(tablesLayout, FIELDS)).not.toThrow();
    expect(() =>
      parseWorksheetLayout(
        {
          ...tablesLayout,
          tables: [
            {
              ...tablesLayout.tables[0],
              rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['invented', 'thought'] }],
            },
          ],
        },
        FIELDS,
      ),
    ).toThrow();
  });

  it('rejects the same field id used by two columns across tables', () => {
    const result = worksheetLayoutSchema.safeParse({
      type: 'table',
      tables: [
        tablesLayout.tables[0],
        {
          id: 'table-2',
          title: 'Bảng 2',
          columns: [{ id: 'situation', label: 'Trùng' }],
          rows: [],
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects unknown/nested keys instead of silently dropping them', () => {
    const result = worksheetLayoutSchema.safeParse({
      type: 'table',
      tables: [
        {
          ...tablesLayout.tables[0],
          nested: { tables: tablesLayout.tables },
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('enforces the size limits', () => {
    const tooManyTables = Array.from({ length: MAX_WORKSHEET_TABLES + 1 }, (_unused, index) => ({
      id: `table-${index}`,
      title: `Bảng ${index}`,
      columns: [{ id: `field-${index}`, label: 'Cột' }],
      rows: [],
    }));
    expect(worksheetLayoutSchema.safeParse({ type: 'table', tables: tooManyTables }).success).toBe(
      false,
    );

    const tooManyColumns = Array.from({ length: MAX_TABLE_COLUMNS + 1 }, (_unused, index) => ({
      id: `field-${index}`,
      label: `Cột ${index}`,
    }));
    expect(
      worksheetLayoutSchema.safeParse({
        type: 'table',
        tables: [{ id: 'table-1', title: 'Bảng', columns: tooManyColumns, rows: [] }],
      }).success,
    ).toBe(false);

    const tooManyRows = Array.from({ length: MAX_TABLE_ROWS + 1 }, (_unused, index) => ({
      id: `row-${index}`,
      label: `Dòng ${index}`,
      cells: [null],
    }));
    expect(
      worksheetLayoutSchema.safeParse({
        type: 'table',
        tables: [
          {
            id: 'table-1',
            title: 'Bảng',
            columns: [{ id: 'field-1', label: 'Cột' }],
            rows: tooManyRows,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('keeps the fixed column width and row height the therapist dragged', () => {
    const sized = {
      type: 'table' as const,
      tables: [
        {
          id: 'table-1',
          title: 'Bảng',
          columns: [
            { id: 'col-1', label: 'A', width: 220 },
            { id: 'col-2', label: 'B' },
          ],
          rows: [{ id: 'row-1', label: '', height: 72, cells: [null, null] }],
        },
      ],
    };
    const parsed = worksheetLayoutSchema.parse(sized);
    expect(parsed.tables[0]?.columns[0]?.width).toBe(220);
    expect(parsed.tables[0]?.columns[1]).not.toHaveProperty('width');
    expect(parsed.tables[0]?.rows[0]?.height).toBe(72);
  });

  it('rejects sizes outside the accepted pixel bounds', () => {
    const build = (width: number, height: number) => ({
      type: 'table' as const,
      tables: [
        {
          id: 'table-1',
          title: 'Bảng',
          columns: [{ id: 'col-1', label: 'A', width }],
          rows: [{ id: 'row-1', label: '', height, cells: [null] }],
        },
      ],
    });

    expect(worksheetLayoutSchema.safeParse(build(0, 48)).success).toBe(false);
    expect(worksheetLayoutSchema.safeParse(build(5000, 48)).success).toBe(false);
    expect(worksheetLayoutSchema.safeParse(build(220, 0)).success).toBe(false);
    expect(worksheetLayoutSchema.safeParse(build(220, 5000)).success).toBe(false);
    expect(worksheetLayoutSchema.safeParse(build(220, 48)).success).toBe(true);
  });

  it('clones the layout so later edits to the source cannot mutate the snapshot', () => {    const source = worksheetLayoutSchema.parse(tablesLayout);
    const clone = cloneWorksheetLayout(source);

    expect(clone).toEqual(source);
    expect(clone).not.toBe(source);
    expect(clone.tables[0]).not.toBe(source.tables[0]);
    expect(clone.tables[0]?.columns[0]).not.toBe(source.tables[0]?.columns[0]);

    clone.tables[0]!.title = 'Đã đổi';
    expect(source.tables[0]?.title).toBe('Bản ghi suy nghĩ');
  });
});

describe('handout fields envelope', () => {
  it('reads the legacy plain array', () => {
    const parsed = parseHandoutFields(JSON.stringify([{ id: 'situation', label: 'Tình huống' }]));
    expect(parsed.fields).toHaveLength(1);
    expect(parsed.layout).toBeNull();
  });

  it('reads the { fields, layout } envelope', () => {
    const parsed = parseHandoutFields(
      JSON.stringify({ fields: [{ id: 'situation', label: 'Tình huống' }], layout: tablesLayout }),
    );
    expect(parsed.fields).toHaveLength(1);
    expect(parsed.layout?.tables[0]?.columns[0]?.id).toBe('situation');
  });

  it('returns nulls for a missing or corrupt column instead of throwing', () => {
    expect(parseHandoutFields(null)).toEqual({ fields: null, layout: null });
    expect(parseHandoutFields('')).toEqual({ fields: null, layout: null });
    expect(parseHandoutFields('not json')).toEqual({ fields: null, layout: null });
    expect(parseHandoutFields('{"fields":"x"}')).toEqual({ fields: null, layout: null });
  });

  it('writes an envelope only when a layout exists, keeping old arrays otherwise', () => {
    const fields = [{ id: 'situation', label: 'Tình huống' }];
    expect(serializeHandoutFields(fields, null)).toBe(JSON.stringify(fields));

    const encoded = serializeHandoutFields(fields, tablesLayout);
    expect(encoded).not.toBeNull();
    expect(JSON.parse(encoded as string)).toMatchObject({
      fields,
      layout: { type: 'table' },
    });
    expect(serializeHandoutFields(null, null)).toBeNull();
    // Mảng rỗng giữ nguyên hành vi cũ (chuỗi "[]"), không đổi thành NULL.
    expect(serializeHandoutFields([], null)).toBe('[]');
  });
});
