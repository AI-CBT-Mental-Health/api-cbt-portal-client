/**
 * Snapshot worksheet giữ layout bảng: clone bất biến, validate references,
 * và vẫn validate được bài nộp dạng rows cũ.
 */
import { describe, expect, it } from 'vitest';

import {
  buildWorksheetSnapshot,
  parseWorksheetSnapshot,
  validateWorksheetRows,
} from '../../src/modules/exercises/domain/worksheetAssignment.js';

const FIELDS = [
  { id: 'situation', label: '(1) Tình huống', type: 'textarea', required: true },
  { id: 'thought', label: '(2) Suy nghĩ', type: 'textarea', required: true },
  { id: 'emotion', label: '(3) Cảm xúc', type: 'text' },
];

const LAYOUT = {
  type: 'table' as const,
  tables: [
    {
      id: 'table-1',
      title: 'Bản ghi suy nghĩ',
      columns: [
        { id: 'situation', label: '(1) Tình huống' },
        { id: 'thought', label: '(2) Suy nghĩ' },
        { id: 'emotion', label: '(3) Cảm xúc' },
      ],
      rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['situation', 'thought', 'emotion'] }],
    },
  ],
};

const entry = {
  id: 'thought-record',
  title: 'Thought Record',
  category: 'cognitive',
  duration: null,
  source: 'Provider Guide p.145',
  description: null,
  fields: FIELDS,
  layout: LAYOUT,
  version: 1,
};

describe('worksheet snapshot with table layout', () => {
  it('keeps the layout alongside the flat fields', () => {
    const snapshot = buildWorksheetSnapshot(entry);
    expect(snapshot.layout?.tables[0]?.columns.map((column) => column.id)).toEqual([
      'situation',
      'thought',
      'emotion',
    ]);
    expect(snapshot.fields.map((field) => field.id)).toEqual(['situation', 'thought', 'emotion']);
  });

  it('clones the layout so mutating the source does not change the snapshot', () => {
    const mutableLayout = structuredClone(LAYOUT);
    const snapshot = buildWorksheetSnapshot({ ...entry, layout: mutableLayout });

    mutableLayout.tables[0]!.title = 'Đã đổi';
    mutableLayout.tables[0]!.columns[0]!.label = 'Đã đổi';

    expect(snapshot.layout?.tables[0]?.title).toBe('Bản ghi suy nghĩ');
    expect(snapshot.layout?.tables[0]?.columns[0]?.label).toBe('(1) Tình huống');
  });

  it('rejects a layout that references a field missing from the snapshot', () => {
    expect(() =>
      buildWorksheetSnapshot({
        ...entry,
        layout: {
          ...LAYOUT,
          tables: [
            {
              ...LAYOUT.tables[0],
              rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['situation', 'invented', null] }],
            },
          ],
        },
      }),
    ).toThrow();
  });

  it('keeps printed text cells out of the field references', () => {
    const snapshot = buildWorksheetSnapshot({
      ...entry,
      layout: {
        ...LAYOUT,
        tables: [
          {
            ...LAYOUT.tables[0],
            columns: [
              { id: 'col-1', label: 'Sự kiện' },
              { id: 'col-2', label: 'Danh sách tâm trạng' },
            ],
            rows: [
              {
                id: 'row-1',
                label: '1. Sự kiện',
                cells: ['situation', { text: 'Lo âu (Anxious)' }],
              },
            ],
          },
        ],
      },
    });

    expect(snapshot.layout?.tables[0]?.rows[0]?.cells).toEqual([
      'situation',
      { text: 'Lo âu (Anxious)' },
    ]);
  });

  it('keeps working without a layout (legacy handout)', () => {
    const snapshot = buildWorksheetSnapshot({ ...entry, layout: undefined });
    expect(snapshot.layout ?? null).toBeNull();
    expect(parseWorksheetSnapshot(JSON.stringify(snapshot))?.layout ?? null).toBeNull();
  });

  it('round-trips layout through the ntext column', () => {
    const snapshot = buildWorksheetSnapshot(entry);
    expect(parseWorksheetSnapshot(JSON.stringify(snapshot))?.layout).toEqual(snapshot.layout);
  });

  it('accepts the legacy columns/rows layout', () => {
    const snapshot = buildWorksheetSnapshot({
      ...entry,
      layout: { type: 'table', columns: ['A', 'B'], rows: ['x'] },
    });
    expect(snapshot.layout?.tables[0]?.columns.map((column) => column.label)).toEqual(['A', 'B']);
  });

  it('still validates legacy worksheet rows against the snapshot', () => {
    const snapshot = buildWorksheetSnapshot({ ...entry, layout: undefined });

    expect(
      validateWorksheetRows(snapshot, {
        worksheetRows: [
          { fieldId: 'situation', value: 'Họp trễ' },
          { fieldId: 'thought', value: 'Tôi vô trách nhiệm' },
        ],
      }).valid,
    ).toBe(true);

    expect(
      validateWorksheetRows(snapshot, {
        worksheetRows: [{ fieldId: 'situation', value: 'Họp trễ' }],
      }).valid,
    ).toBe(false);
  });
});
