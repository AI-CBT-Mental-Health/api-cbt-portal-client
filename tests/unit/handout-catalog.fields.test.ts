/**
 * Contract for the `handout_definitions.fields` envelope and its layout.
 *
 * The FE (`cbt-portal-client`) sends either:
 *  - legacy: `{ type: 'table', columns: [{ id, label }], rows: [{ id, label }] }`
 *    (see `staticHandouts.js`), or
 *  - modern: `{ type: 'table', tables: [{ columns, rows: [{ cells }] }] }`.
 *
 * The backend must accept both, keep the envelope readable for old plain
 * arrays, and never throw on corrupt rows (one bad row must not break the
 * whole catalog listing).
 */
import { describe, expect, it } from 'vitest';

import {
  parseHandoutFields,
  serializeHandoutFields,
} from '../../src/modules/handout-catalog/domain/handoutFields.js';
import { worksheetLayoutSchema } from '../../src/modules/exercises/domain/worksheetLayout.js';
import { buildWorksheetSnapshot } from '../../src/modules/exercises/domain/worksheetAssignment.js';

const FIELDS = [
  { id: 'field-1', label: 'Tình huống', type: 'textarea', required: true },
  { id: 'field-2', label: 'Suy nghĩ', type: 'textarea', required: true },
];

/** Exactly the shape `staticHandouts.js` builds (legacy columns/rows, no cells). */
const FE_LEGACY_LAYOUT = {
  type: 'table' as const,
  columns: [
    { id: 'field-1', label: 'Tình huống' },
    { id: 'field-2', label: 'Suy nghĩ' },
  ],
  rows: [
    { id: 'row-1', label: 'Dòng 1' },
    { id: 'row-2', label: 'Dòng 2' },
  ],
};

const MODERN_LAYOUT = {
  type: 'table' as const,
  tables: [
    {
      id: 'table-1',
      title: 'Bản ghi suy nghĩ',
      columns: [
        { id: 'field-1', label: 'Tình huống' },
        { id: 'field-2', label: 'Suy nghĩ' },
      ],
      rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['field-1', 'field-2'] }],
    },
  ],
};

describe('handout fields envelope', () => {
  it('keeps a plain legacy array readable with a null layout', () => {
    expect(parseHandoutFields(JSON.stringify(FIELDS))).toEqual({ fields: FIELDS, layout: null });
  });

  it('reads fields + layout back from the envelope', () => {
    const parsed = parseHandoutFields(serializeHandoutFields(FIELDS, MODERN_LAYOUT));
    expect(parsed.fields).toEqual(FIELDS);
    expect(parsed.layout).toEqual(MODERN_LAYOUT);
  });

  it('round-trips a layout that only exists in the envelope', () => {
    const parsed = parseHandoutFields(serializeHandoutFields(undefined, MODERN_LAYOUT));
    expect(parsed.layout).toEqual(MODERN_LAYOUT);
    expect(parsed.fields).toEqual([]);
  });

  it.each([null, undefined, '', 'not json', '{"fields":"x"}', '"a string"', '42'])(
    'returns nulls for corrupt input %s instead of throwing',
    (raw) => {
      expect(parseHandoutFields(raw)).toEqual({
        fields: null,
        layout: null,
      });
    },
  );

  it('serializes null when there is nothing to store, and [] as "[]"', () => {
    expect(serializeHandoutFields(null, null)).toBeNull();
    expect(serializeHandoutFields(undefined, undefined)).toBeNull();
    expect(serializeHandoutFields([], null)).toBe('[]');
  });

  it('prefers the layout envelope over a plain array when a layout is present', () => {
    const encoded = serializeHandoutFields(FIELDS, MODERN_LAYOUT);
    expect(JSON.parse(encoded as string)).toEqual({ fields: FIELDS, layout: MODERN_LAYOUT });
  });
});

describe('layout compatibility with the FE static worksheets', () => {
  it('accepts the FE legacy columns/rows layout and normalizes rows to null cells', () => {
    const layout = worksheetLayoutSchema.parse(FE_LEGACY_LAYOUT);
    expect(layout.tables).toHaveLength(1);
    expect(layout.tables[0]?.columns).toEqual(FE_LEGACY_LAYOUT.columns);
    expect(layout.tables[0]?.rows.map((row) => row.cells)).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it('accepts the FE modern tables layout unchanged', () => {
    expect(worksheetLayoutSchema.parse(MODERN_LAYOUT)).toEqual(MODERN_LAYOUT);
  });

  it('keeps only the id of a legacy column that already has one', () => {
    const layout = worksheetLayoutSchema.parse({
      type: 'table',
      tables: [
        {
          id: 'table-1',
          title: 'T',
          columns: [{ id: 'field-1', label: 'A' }],
          rows: [],
        },
      ],
    });
    expect(layout.tables[0]?.columns[0]).toEqual({ id: 'field-1', label: 'A' });
  });

  it('falls back to generated ids when legacy columns carry no id', () => {
    const layout = worksheetLayoutSchema.parse({
      type: 'table',
      columns: [{ label: 'A' }, { title: 'B' }, { id: 'C' }],
      rows: [],
    });
    expect(layout.tables[0]?.columns.map((column) => column.id)).toEqual([
      'column-1',
      'column-2',
      'C',
    ]);
    expect(layout.tables[0]?.columns.map((column) => column.label)).toEqual(['A', 'B', 'C']);
  });

  it('drops legacy entries without a usable label', () => {
    const layout = worksheetLayoutSchema.parse({
      type: 'table',
      columns: ['A', 42, null, {}],
      rows: [],
    });
    expect(layout.tables[0]?.columns).toEqual([{ id: 'column-1', label: 'A' }]);
  });

  it('accepts FE string columns/rows from the older static definitions', () => {
    const layout = worksheetLayoutSchema.parse({
      type: 'table',
      columns: ['A', 'B'],
      rows: ['x'],
    });
    expect(layout.tables[0]?.columns.map((column) => column.label)).toEqual(['A', 'B']);
    expect(layout.tables[0]?.rows[0]?.cells).toEqual([null, null]);
  });

  it('keeps a legacy layout readable through the ntext column', () => {
    const normalized = worksheetLayoutSchema.parse(FE_LEGACY_LAYOUT);
    const parsed = parseHandoutFields(serializeHandoutFields(FIELDS, normalized));
    expect(parsed.layout).toEqual(normalized);
    expect(worksheetLayoutSchema.safeParse(parsed.layout).success).toBe(true);
  });

  it('accepts cells that carry per-cell fields instead of the column ids', () => {
    // Cột chỉ là tiêu đề hiển thị (`col-1`, `record-col-2`…), field nằm ở ô.
    const result = worksheetLayoutSchema.safeParse({
      type: 'table',
      tables: [
        {
          ...MODERN_LAYOUT.tables[0],
          rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['field-2', 'field-1'] }],
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('feeds the FE legacy layout into a worksheet snapshot without losing columns', () => {
    const snapshot = buildWorksheetSnapshot({
      id: 'hd-1',
      title: 'Thought record',
      fields: FIELDS,
      layout: FE_LEGACY_LAYOUT,
    });
    expect(snapshot.layout?.tables[0]?.columns.map((column) => column.id)).toEqual([
      'field-1',
      'field-2',
    ]);
    expect(snapshot.layout?.tables[0]?.rows.map((row) => row.cells)).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it('rejects a catalog layout that references a field the snapshot does not have', () => {
    expect(() =>
      buildWorksheetSnapshot({
        id: 'hd-1',
        title: 'Broken layout',
        fields: FIELDS,
        layout: {
          type: 'table',
          tables: [
            {
              id: 'table-1',
              title: '',
              columns: [{ id: 'col-1', label: 'Bịa' }],
              rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['invented'] }],
            },
          ],
        },
      }),
    ).toThrow();
  });
});

