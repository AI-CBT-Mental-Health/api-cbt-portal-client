/**
 * Unit tests for `HandoutCatalogService` against a fake Drizzle client.
 *
 * The fake models only the query shapes the service uses:
 *  - `select().top(1).from().where()` (findById)
 *  - `select().from().where().orderBy()` (list)
 *  - `insert().output().values()` (create)
 *  - `update().set().where()` / `.output()` (update, soft delete)
 *
 * Real DB filtering (scope/privacy/soft delete) is covered by the MSSQL
 * integration suite; here we pin the service contract: validation, ownership
 * guards, partial patch semantics and envelope serialization.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HandoutCatalogService, MAX_HANDOUT_FIELDS } from '../../src/modules/handout-catalog/application/HandoutCatalogService.js';
import type { Db } from '../../src/database/db.js';

const ACTOR = 'u-actor';
const OTHER = 'u-other';

const FIELDS = [
  { id: 'field-1', label: 'Tình huống', type: 'textarea', required: true },
  { id: 'field-2', label: 'Suy nghĩ', type: 'textarea', required: true },
];

const MODERN_LAYOUT = {
  type: 'table',
  tables: [
    {
      id: 'table-1',
      title: 'Bảng 1',
      columns: FIELDS.map((field) => ({ id: field.id, label: field.label })),
      rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['field-1', 'field-2'] }],
    },
  ],
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'hd-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    title: 'Bài tập',
    category: 'general',
    duration: null,
    source: null,
    description: null,
    fields: null,
    fileUrl: null,
    filePublicId: null,
    fileName: null,
    fileSize: null,
    fileMime: null,
    scope: 'personal',
    createdById: ACTOR,
    version: 1,
    ...overrides,
  };
}

let selectQueue: unknown[][];
let updateOutput: Record<string, unknown> | null;
const insertCalls: Record<string, unknown>[] = [];
const updateCalls: Record<string, unknown>[] = [];

function selectChain(): Record<string, unknown> {
  const chain: Record<string, unknown> = {
    top: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(selectQueue.shift() ?? []).then(resolve, reject),
  };
  return chain;
}

function buildDb(): Db {
  return {
    select: vi.fn(() => selectChain()),
    insert: vi.fn(() => ({
      output: () => ({
        values: (values: Record<string, unknown>) => {
          insertCalls.push(values);
          return Promise.resolve([row(values)]);
        },
      }),
    })),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => {
        updateCalls.push(values);
        return {
          where: () => ({
            output: () =>
              Promise.resolve(updateOutput ? [{ ...updateOutput, ...values }] : []),
            then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
              Promise.resolve({ rowsAffected: [1] }).then(resolve, reject),
          }),
        };
      },
    })),
  } as unknown as Db;
}

let service: HandoutCatalogService;

beforeEach(() => {
  selectQueue = [];
  updateOutput = null;
  insertCalls.length = 0;
  updateCalls.length = 0;
  service = new HandoutCatalogService(buildDb());
});

describe('createPersonal', () => {
  it('forces scope=personal, owner and version=1', async () => {
    const created = await service.createPersonal(ACTOR, { title: 'Mới' });
    expect(created.scope).toBe('personal');
    expect(created.createdById).toBe(ACTOR);
    expect(created.version).toBe(1);
    expect(created.category).toBe('general');
  });

  it('stores fields + layout as one envelope in the ntext column', async () => {
    await service.createPersonal(ACTOR, {
      title: 'Có bảng',
      fields: FIELDS as never,
      layout: MODERN_LAYOUT as never,
    });
    const stored = insertCalls[0]?.fields as string;
    expect(JSON.parse(stored)).toEqual({ fields: FIELDS, layout: MODERN_LAYOUT });
  });

  it('stores a plain array when there is a layout-less field list', async () => {
    await service.createPersonal(ACTOR, { title: 'Không bảng', fields: FIELDS as never });
    expect(insertCalls[0]?.fields).toBe(JSON.stringify(FIELDS));
  });

  it('rejects a field with an unknown type (422)', async () => {
    await expect(
      service.createPersonal(ACTOR, {
        title: 'x',
        fields: [{ id: 'a', label: 'A', type: 'bogus' as never }],
      }),
    ).rejects.toMatchObject({ status: 422 });
    expect(insertCalls).toHaveLength(0);
  });

  it('rejects duplicate field ids (422)', async () => {
    await expect(
      service.createPersonal(ACTOR, {
        title: 'x',
        fields: [
          { id: 'dup', label: 'A', type: 'text' },
          { id: 'dup', label: 'B', type: 'text' },
        ],
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('rejects a layout that references a field not in the form (422)', async () => {
    await expect(
      service.createPersonal(ACTOR, {
        title: 'x',
        fields: FIELDS as never,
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
        } as never,
      }),
    ).rejects.toMatchObject({ status: 422 });
    expect(insertCalls).toHaveLength(0);
  });

  it('rejects a layout without the fields it references (422)', async () => {
    await expect(
      service.createPersonal(ACTOR, { title: 'x', layout: MODERN_LAYOUT as never }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('rejects too many fields (422)', async () => {
    const tooMany = Array.from({ length: MAX_HANDOUT_FIELDS + 1 }, (_unused, index) => ({
      id: `f-${index}`,
      label: `F${index}`,
      type: 'text',
    }));
    await expect(
      service.createPersonal(ACTOR, { title: 'x', fields: tooMany as never }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('rejects too many options and over-long options (422)', async () => {
    const manyOptions = Array.from({ length: 201 }, (_unused, index) => `o${index}`);
    await expect(
      service.createPersonal(ACTOR, {
        title: 'x',
        fields: [{ id: 'a', label: 'A', type: 'select', options: manyOptions }],
      }),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      service.createPersonal(ACTOR, {
        title: 'x',
        fields: [{ id: 'a', label: 'A', type: 'select', options: ['x'.repeat(501)] }],
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('rejects a non-array options value (422)', async () => {
    await expect(
      service.createPersonal(ACTOR, {
        title: 'x',
        fields: [{ id: 'a', label: 'A', type: 'select', options: 'nope' as never }],
      }),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe('listForCounselor', () => {
  it('maps rows and parses the envelope into fields + layout', async () => {
    selectQueue = [
      [
        row({ id: 'hd-global', scope: 'global', fields: JSON.stringify({ fields: FIELDS, layout: MODERN_LAYOUT }) }),
        row({ id: 'hd-own', fields: JSON.stringify(FIELDS) }),
      ],
    ];
    const rows = await service.listForCounselor(ACTOR);
    expect(rows.map((r) => r.id)).toEqual(['hd-global', 'hd-own']);
    expect(rows[0]?.layout).toEqual(MODERN_LAYOUT);
    expect(rows[0]?.fields).toEqual(FIELDS);
    expect(rows[1]?.layout).toBeNull();
  });

  it('turns a corrupt fields column into nulls instead of crashing the list', async () => {
    selectQueue = [[row({ fields: 'not json' })]];
    const rows = await service.listForCounselor(ACTOR);
    expect(rows[0]?.fields).toBeNull();
    expect(rows[0]?.layout).toBeNull();
  });
});

describe('getByIdForCounselor', () => {
  it('returns a global handout to any counselor', async () => {
    selectQueue = [[row({ scope: 'global', createdById: null })]];
    expect((await service.getByIdForCounselor('hd-1', OTHER)).id).toBe('hd-1');
  });

  it("returns the owner's own personal handout", async () => {
    selectQueue = [[row()]];
    expect((await service.getByIdForCounselor('hd-1', ACTOR)).id).toBe('hd-1');
  });

  it("forbids reading another counselor's personal handout (403)", async () => {
    selectQueue = [[row()]];
    await expect(service.getByIdForCounselor('hd-1', OTHER)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('returns 404 when the handout does not exist', async () => {
    selectQueue = [[]];
    await expect(service.getByIdForCounselor('missing', ACTOR)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('updateForCounselor', () => {
  it('patches only the given fields and bumps the version', async () => {
    const existing = row({ fields: JSON.stringify(FIELDS) });
    selectQueue = [[existing]];
    updateOutput = existing;

    const updated = await service.updateForCounselor('hd-1', ACTOR, { title: 'Mới' }, 'therapist');
    expect(updated.title).toBe('Mới');
    expect(updated.version).toBe(2);
    expect(updateCalls[0]).not.toHaveProperty('category');
    expect(updateCalls[0]).not.toHaveProperty('fields');
  });

  it('rewrites the envelope when only the layout changes, keeping fields', async () => {
    const existing = row({ fields: JSON.stringify({ fields: FIELDS, layout: MODERN_LAYOUT }) });
    selectQueue = [[existing]];
    updateOutput = existing;

    await service.updateForCounselor('hd-1', ACTOR, { layout: null }, 'therapist');
    // Clearing the layout downgrades the envelope back to a plain array.
    expect(updateCalls[0]?.fields).toBe(JSON.stringify(FIELDS));
  });

  it('validates a new layout against the existing fields', async () => {
    const existing = row({ fields: JSON.stringify(FIELDS) });
    selectQueue = [[existing]];

    await expect(
      service.updateForCounselor(
        'hd-1',
        ACTOR,
        {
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
          } as never,
        },
        'therapist',
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(updateCalls).toHaveLength(0);
  });

  it('forbids a counselor from editing a global handout (403)', async () => {
    selectQueue = [[row({ scope: 'global', createdById: null })]];
    await expect(
      service.updateForCounselor('hd-1', ACTOR, { title: 'x' }, 'therapist'),
    ).rejects.toMatchObject({ status: 403 });
    expect(updateCalls).toHaveLength(0);
  });

  it('allows an admin to edit a global handout', async () => {
    const existing = row({ scope: 'global', createdById: null });
    selectQueue = [[existing]];
    updateOutput = existing;
    const updated = await service.updateForCounselor('hd-1', ACTOR, { title: 'Admin' }, 'admin');
    expect(updated.title).toBe('Admin');
  });

  it("forbids editing another counselor's personal handout (403)", async () => {
    selectQueue = [[row()]];
    await expect(
      service.updateForCounselor('hd-1', OTHER, { title: 'x' }, 'supervisor'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('returns 404 for a missing handout', async () => {
    selectQueue = [[]];
    await expect(
      service.updateForCounselor('missing', ACTOR, { title: 'x' }, 'admin'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('throws when the update affects no row (race with a hard delete)', async () => {
    selectQueue = [[row()]];
    updateOutput = null;
    await expect(
      service.updateForCounselor('hd-1', ACTOR, { title: 'x' }, 'therapist'),
    ).rejects.toThrow(/No row found/);
  });
});

describe('softDeleteForCounselor', () => {
  it('sets deleted_at instead of deleting the row', async () => {
    selectQueue = [[row()]];
    await service.softDeleteForCounselor('hd-1', ACTOR, 'therapist');
    expect(updateCalls[0]?.deletedAt).toEqual(expect.any(String));
  });

  it('forbids a counselor from deleting a global handout (403)', async () => {
    selectQueue = [[row({ scope: 'global', createdById: null })]];
    await expect(
      service.softDeleteForCounselor('hd-1', ACTOR, 'therapist'),
    ).rejects.toMatchObject({ status: 403 });
    expect(updateCalls).toHaveLength(0);
  });

  it('allows an admin to delete a global handout', async () => {
    selectQueue = [[row({ scope: 'global', createdById: null })]];
    await service.softDeleteForCounselor('hd-1', ACTOR, 'admin');
    expect(updateCalls).toHaveLength(1);
  });

  it("forbids deleting another counselor's personal handout (403)", async () => {
    selectQueue = [[row()]];
    await expect(
      service.softDeleteForCounselor('hd-1', OTHER, 'therapist'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('returns 404 when the row is already gone', async () => {
    selectQueue = [[]];
    await expect(
      service.softDeleteForCounselor('missing', ACTOR, 'therapist'),
    ).rejects.toMatchObject({ status: 404 });
  });
});
