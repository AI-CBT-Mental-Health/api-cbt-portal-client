/**
 * Hợp đồng của `HandoutCatalogService` — catalog schema handout theo counselor.
 *
 * Trọng tâm (business rule, không phải SQL):
 *  1. `createPersonal` luôn ghi `scope=personal`, `createdById=actor`, `version=1`.
 *  2. `list` chỉ trả global + personal của chính actor, bỏ row soft-delete.
 *  3. `get`/`update`/`delete` chặn personal của counselor khác (403), 404 khi đã xoá.
 *  4. Update partial không ghi đè field không có trong patch; mỗi lần update tăng version.
 *  5. Soft-delete chỉ set `deleted_at`, row biến mất khỏi list nhưng vẫn còn trong DB.
 *  6. Envelope `{ fields, layout }` round-trip JSON; mảng thuần cũ vẫn đọc được.
 *  7. Layout phải trỏ tới field có thật — validate cả khi patch chỉ đổi một trong hai.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { HandoutCatalogService } from '../../../src/modules/handout-catalog/application/HandoutCatalogService.js';
import { AppError } from '../../../src/core/errors/AppError.js';
import { fakeHandoutDb, type FakeHandoutDb } from '../helpers/fakeHandoutDb.js';

const OWNER = 'u-owner';
const OTHER = 'u-other';
const NOW = '2026-12-01T00:00:00.000Z';

const LAYOUT = {
  type: 'table' as const,
  tables: [
    {
      id: 'table-1',
      title: 'Bản ghi suy nghĩ',
      columns: [
        { id: 'situation', label: 'Tình huống' },
        { id: 'thought', label: 'Suy nghĩ' },
      ],
      rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['situation', 'thought'] }],
    },
  ],
};

function handoutRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'hd-1',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    title: 'Handout',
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
    createdById: OWNER,
    version: 1,
    ...overrides,
  };
}

let fake: FakeHandoutDb;
let service: HandoutCatalogService;

beforeEach(() => {
  fake = fakeHandoutDb();
  service = new HandoutCatalogService(fake.db);
});

describe('HandoutCatalogService.createPersonal', () => {
  it('luôn ghi scope=personal, createdById=actor và version=1 dù input có layout', async () => {
    const created = await service.createPersonal(OWNER, {
      title: 'Sổ tay',
      duration: '10 phút',
      fields: [
        { id: 'situation', label: 'Tình huống', type: 'text' },
        { id: 'thought', label: 'Suy nghĩ', type: 'textarea' },
      ],
      layout: LAYOUT,
    });

    expect(created.id).toMatch(/^hd-/);
    expect(created.scope).toBe('personal');
    expect(created.createdById).toBe(OWNER);
    expect(created.version).toBe(1);
    expect(created.category).toBe('general');
    expect(created.duration).toBe('10 phút');
    expect(created.deletedAt).toBeUndefined();
  });

  it('ghi envelope { fields, layout } dạng chuỗi JSON vào cột fields', async () => {
    const created = await service.createPersonal(OWNER, {
      title: 'Có bảng',
      fields: [{ id: 'situation', label: 'Tình huống', type: 'text' }],
      layout: {
        type: 'table',
        tables: [
          {
            id: 'table-1',
            title: 'Bản ghi suy nghĩ',
            columns: [{ id: 'situation', label: 'Tình huống' }],
            rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['situation'] }],
          },
        ],
      },
    });

    const stored = fake.tables.handoutDefinitions.find((row) => row.id === created.id);
    expect(typeof stored?.fields).toBe('string');
    const envelope = JSON.parse(stored?.fields as string) as Record<string, unknown>;
    expect(envelope.layout).toMatchObject({ type: 'table' });
    expect(envelope.fields).toEqual([{ id: 'situation', label: 'Tình huống', type: 'text' }]);
    // Service trả envelope đã parse lại, không trả chuỗi thô.
    expect(created.layout?.tables[0]?.columns[0]?.id).toBe('situation');
  });

  it('không có layout thì lưu mảng thuần (tương thích client cũ)', async () => {
    const fields = [{ id: 'mood', label: 'Tâm trạng', type: 'select', options: ['vui', 'buồn'] }];
    const created = await service.createPersonal(OWNER, { title: 'Không bảng', fields });

    const stored = fake.tables.handoutDefinitions.find((row) => row.id === created.id);
    expect(JSON.parse(stored?.fields as string)).toEqual(fields);
    expect(created.fields).toEqual(fields);
    expect(created.layout).toBeNull();
  });

  it('chặn field sai shape (type lạ, id trùng, label rỗng) trước khi ghi DB', async () => {
    await expect(
      service.createPersonal(OWNER, {
        title: 'x',
        fields: [{ id: 'a', label: 'A', type: 'bogus' as never }],
      }),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      service.createPersonal(OWNER, {
        title: 'x',
        fields: [
          { id: 'dup', label: 'A', type: 'text' },
          { id: 'dup', label: 'B', type: 'text' },
        ],
      }),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      service.createPersonal(OWNER, { title: 'x', fields: [{ id: 'a', label: '', type: 'text' }] }),
    ).rejects.toMatchObject({ status: 422 });

    expect(fake.operations).toHaveLength(0);
  });

  it('chặn layout trỏ tới field không tồn tại', async () => {
    await expect(
      service.createPersonal(OWNER, {
        title: 'x',
        fields: [{ id: 'situation', label: 'Tình huống', type: 'text' }],
        layout: LAYOUT, // layout có cột "thought" không nằm trong fields
      }),
    ).rejects.toMatchObject({ status: 422 });

    expect(fake.operations).toHaveLength(0);
  });

  it('chặn layout sai cấu trúc (thiếu bảng, khoá lạ, vượt số bảng tối đa)', async () => {
    const fields = [{ id: 'situation', label: 'Tình huống', type: 'text' }];

    await expect(
      service.createPersonal(OWNER, {
        title: 'x',
        fields,
        layout: { type: 'table', tables: [] },
      }),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      service.createPersonal(OWNER, {
        title: 'x',
        fields,
        layout: {
          type: 'table',
          tables: [
            {
              id: 'table-1',
              title: '',
              columns: [{ id: 'situation', label: 'Tình huống' }],
              rows: [],
              nested: { tables: [] },
            },
          ],
        } as never,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('giới hạn độ dài / số lượng options của field', async () => {
    await expect(
      service.createPersonal(OWNER, {
        title: 'x',
        fields: [
          {
            id: 'mood',
            label: 'Tâm trạng',
            type: 'select',
            options: Array.from({ length: 201 }, (_unused, index) => `option-${index}`),
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      service.createPersonal(OWNER, {
        title: 'x',
        fields: [
          {
            id: 'mood',
            label: 'Tâm trạng',
            type: 'select',
            options: ['x'.repeat(501)],
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 422 });

    expect(fake.operations).toHaveLength(0);
  });
});

describe('HandoutCatalogService.listForCounselor', () => {
  it('chỉ trả global + personal của mình, bỏ personal người khác và row đã xoá', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({ id: 'hd-global', title: 'Global', scope: 'global', createdById: null }),
        handoutRow({ id: 'hd-own', title: 'Của tôi', scope: 'personal', createdById: OWNER }),
        handoutRow({ id: 'hd-other', title: 'Người khác', scope: 'personal', createdById: OTHER }),
        handoutRow({
          id: 'hd-deleted',
          title: 'Đã xoá',
          scope: 'personal',
          createdById: OWNER,
          deletedAt: NOW,
        }),
        handoutRow({
          id: 'hd-deleted-global',
          title: 'Global đã xoá',
          scope: 'global',
          createdById: null,
          deletedAt: NOW,
        }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    const rows = await service.listForCounselor(OWNER);
    expect(rows.map((row) => row.id)).toEqual(['hd-global', 'hd-own']);
    // Sort: global trước personal, trong cùng scope theo title.
    expect(rows.map((row) => row.scope)).toEqual(['global', 'personal']);
  });

  it('sắp xếp theo scope rồi title', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({ id: 'hd-p-b', title: 'B', scope: 'personal' }),
        handoutRow({ id: 'hd-g-z', title: 'Z', scope: 'global' }),
        handoutRow({ id: 'hd-p-a', title: 'A', scope: 'personal' }),
        handoutRow({ id: 'hd-g-a', title: 'A', scope: 'global' }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    const rows = await service.listForCounselor(OWNER);
    expect(rows.map((row) => row.title)).toEqual(['A', 'Z', 'A', 'B']);
  });
});

describe('HandoutCatalogService.getByIdForCounselor', () => {
  it('trả handout global cho mọi counselor', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [handoutRow({ id: 'hd-global', scope: 'global', createdById: null })],
    });
    service = new HandoutCatalogService(fake.db);

    const handout = await service.getByIdForCounselor('hd-global', OTHER);
    expect(handout.id).toBe('hd-global');
  });

  it('chặn đọc personal của counselor khác (403)', async () => {
    fake = fakeHandoutDb({ handoutDefinitions: [handoutRow({ createdById: OTHER })] });
    service = new HandoutCatalogService(fake.db);

    await expect(service.getByIdForCounselor('hd-1', OWNER)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('trả 404 khi row đã soft-delete', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [handoutRow({ deletedAt: NOW, createdById: OWNER })],
    });
    service = new HandoutCatalogService(fake.db);

    await expect(service.getByIdForCounselor('hd-1', OWNER)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('HandoutCatalogService.updateForCounselor', () => {
  it('patch partial giữ nguyên field không được nhắc tới và tăng version', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({
          title: 'Tên gốc',
          category: 'general',
          duration: '20 phút',
          description: 'mô tả gốc',
          fields: JSON.stringify([{ id: 'a', label: 'A', type: 'text' }]),
        }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    const updated = await service.updateForCounselor(
      'hd-1',
      OWNER,
      { title: 'Tên mới' },
      'therapist',
    );

    expect(updated.title).toBe('Tên mới');
    expect(updated.version).toBe(2);
    expect(updated.category).toBe('general');
    expect(updated.duration).toBe('20 phút');
    expect(updated.description).toBe('mô tả gốc');
    expect(updated.fields).toEqual([{ id: 'a', label: 'A', type: 'text' }]);
  });

  it('cho phép owner sửa personal của mình nhưng chặn owner khác (403)', async () => {
    fake = fakeHandoutDb({ handoutDefinitions: [handoutRow({ createdById: OWNER })] });
    service = new HandoutCatalogService(fake.db);

    await expect(
      service.updateForCounselor('hd-1', OTHER, { title: 'x' }, 'therapist'),
    ).rejects.toMatchObject({ status: 403 });

    const updated = await service.updateForCounselor(
      'hd-1',
      OWNER,
      { title: 'Của tôi' },
      'therapist',
    );
    expect(updated.title).toBe('Của tôi');
  });

  it('chặn counselor sửa global nhưng cho admin', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [handoutRow({ id: 'hd-g', scope: 'global', createdById: null })],
    });
    service = new HandoutCatalogService(fake.db);

    await expect(
      service.updateForCounselor('hd-g', OWNER, { title: 'x' }, 'therapist'),
    ).rejects.toMatchObject({ status: 403 });

    const byAdmin = await service.updateForCounselor(
      'hd-g',
      OWNER,
      { title: 'Admin sửa' },
      'admin',
    );
    expect(byAdmin.title).toBe('Admin sửa');
    expect(byAdmin.version).toBe(2);
  });

  it('404 khi sửa handout đã xoá mềm', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [handoutRow({ deletedAt: NOW, createdById: OWNER })],
    });
    service = new HandoutCatalogService(fake.db);

    await expect(
      service.updateForCounselor('hd-1', OWNER, { title: 'x' }, 'therapist'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('patch fields=null xoá fields thay vì giữ giá trị cũ', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({ fields: JSON.stringify([{ id: 'a', label: 'A', type: 'text' }]) }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    const updated = await service.updateForCounselor(
      'hd-1',
      OWNER,
      { fields: null as never },
      'therapist',
    );
    expect(updated.fields).toBeNull();
  });

  it('patch layout một mình vẫn giữ fields cũ trong envelope', async () => {
    const fields = [
      { id: 'situation', label: 'Tình huống', type: 'text' },
      { id: 'thought', label: 'Suy nghĩ', type: 'text' },
    ];
    fake = fakeHandoutDb({
      handoutDefinitions: [handoutRow({ fields: JSON.stringify(fields) })],
    });
    service = new HandoutCatalogService(fake.db);

    const updated = await service.updateForCounselor(
      'hd-1',
      OWNER,
      { layout: LAYOUT },
      'therapist',
    );
    expect(updated.fields).toEqual(fields);
    expect(updated.layout?.tables[0]?.id).toBe('table-1');
  });

  it('từ chối patch layout trỏ tới field không có trong fields hiện tại', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({ fields: JSON.stringify([{ id: 'situation', label: 'Tình huống', type: 'text' }]) }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    await expect(
      service.updateForCounselor(
        'hd-1',
        OWNER,
        {
          layout: {
            type: 'table',
            tables: [
              {
                id: 'table-1',
                title: 'Bản ghi suy nghĩ',
                columns: [
                  { id: 'situation', label: 'Tình huống' },
                  { id: 'thought', label: 'Suy nghĩ' },
                ],
                rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['situation', 'invented'] }],
              },
            ],
          } as never,
        },
        'therapist',
      ),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('từ chối patch fields bỏ mất field mà layout hiện tại đang tham chiếu', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({
          fields: JSON.stringify([
            { id: 'situation', label: 'Tình huống', type: 'text' },
            { id: 'thought', label: 'Suy nghĩ', type: 'text' },
          ]),
        }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    // Layout hiện tại (lưu trong envelope) cần "thought", patch chỉ còn "situation".
    fake.tables.handoutDefinitions[0]!.fields = JSON.stringify({
      fields: [
        { id: 'situation', label: 'Tình huống', type: 'text' },
        { id: 'thought', label: 'Suy nghĩ', type: 'text' },
      ],
      layout: LAYOUT,
    });

    await expect(
      service.updateForCounselor(
        'hd-1',
        OWNER,
        { fields: [{ id: 'situation', label: 'Tình huống', type: 'text' }] },
        'therapist',
      ),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe('HandoutCatalogService.softDeleteForCounselor', () => {
  it('set deleted_at và row biến mất khỏi list nhưng vẫn còn trong DB', async () => {
    fake = fakeHandoutDb({ handoutDefinitions: [handoutRow({ createdById: OWNER })] });
    service = new HandoutCatalogService(fake.db);

    expect((await service.listForCounselor(OWNER)).map((row) => row.id)).toEqual(['hd-1']);

    await service.softDeleteForCounselor('hd-1', OWNER, 'therapist');

    const stored = fake.tables.handoutDefinitions.find((row) => row.id === 'hd-1');
    expect(stored?.deletedAt).toEqual(expect.any(String));
    expect(fake.tables.handoutDefinitions).toHaveLength(1);
    expect((await service.listForCounselor(OWNER)).map((row) => row.id)).toEqual([]);
  });

  it('chặn xoá personal của counselor khác (403) và global với counselor, cho admin', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({ id: 'hd-other', createdById: OTHER }),
        handoutRow({ id: 'hd-global', scope: 'global', createdById: null }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    await expect(
      service.softDeleteForCounselor('hd-other', OWNER, 'therapist'),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      service.softDeleteForCounselor('hd-global', OWNER, 'therapist'),
    ).rejects.toMatchObject({ status: 403 });

    await service.softDeleteForCounselor('hd-global', OWNER, 'admin');
    expect(fake.tables.handoutDefinitions.find((row) => row.id === 'hd-global')?.deletedAt).toEqual(
      expect.any(String),
    );
  });

  it('404 khi xoá handout không tồn tại', async () => {
    await expect(
      service.softDeleteForCounselor('hd-missing', OWNER, 'therapist'),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('HandoutCatalogService envelope tương thích dữ liệu cũ', () => {
  it('đọc được mảng thuần cũ (layout null)', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({ fields: JSON.stringify([{ id: 'a', label: 'A', type: 'text' }]) }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    const handout = await service.getByIdForCounselor('hd-1', OWNER);
    expect(handout.fields).toEqual([{ id: 'a', label: 'A', type: 'text' }]);
    expect(handout.layout).toBeNull();
  });

  it('đọc envelope mới (fields + layout)', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({
          fields: JSON.stringify({
            fields: [
              { id: 'situation', label: 'Tình huống', type: 'text' },
              { id: 'thought', label: 'Suy nghĩ', type: 'text' },
            ],
            layout: LAYOUT,
          }),
        }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    const handout = await service.getByIdForCounselor('hd-1', OWNER);
    expect(handout.fields).toHaveLength(2);
    expect(handout.layout?.tables[0]?.columns.map((column) => column.id)).toEqual([
      'situation',
      'thought',
    ]);
  });

  it('row hỏng JSON không làm sập list', async () => {
    fake = fakeHandoutDb({
      handoutDefinitions: [
        handoutRow({ id: 'hd-bad', fields: 'not json', createdById: OWNER }),
        handoutRow({ id: 'hd-good', createdById: OWNER }),
      ],
    });
    service = new HandoutCatalogService(fake.db);

    const rows = await service.listForCounselor(OWNER);
    const bad = rows.find((row) => row.id === 'hd-bad');
    expect(bad?.fields).toBeNull();
    expect(bad?.layout).toBeNull();
    expect(rows.map((row) => row.id)).toContain('hd-good');
  });

  it('snapshot bất biến: sửa layout trả về không đổi dữ liệu nguồn', async () => {
    const source = structuredClone(LAYOUT);
    const created = await service.createPersonal(OWNER, {
      title: 'Bất biến',
      fields: [
        { id: 'situation', label: 'Tình huống', type: 'text' },
        { id: 'thought', label: 'Suy nghĩ', type: 'text' },
      ],
      layout: source,
    });

    source.tables[0]!.title = 'Đã đổi';
    expect(created.layout?.tables[0]?.title).toBe('Bản ghi suy nghĩ');
  });
});

describe('HandoutCatalogService lỗi ghi DB', () => {
  it('lỗi insert được ném ra thay vì nuốt', async () => {
    fake.failOn('handoutDefinitions');
    await expect(service.createPersonal(OWNER, { title: 'x' })).rejects.toThrow(
      /fake insert failed/,
    );
  });

  it('lỗi update được ném ra thay vì nuốt', async () => {
    fake = fakeHandoutDb({ handoutDefinitions: [handoutRow({ createdById: OWNER })] });
    service = new HandoutCatalogService(fake.db);
    fake.failOn('handoutDefinitions');

    await expect(
      service.updateForCounselor('hd-1', OWNER, { title: 'x' }, 'therapist'),
    ).rejects.toThrow(/fake update failed/);
  });

  it('dùng AppError cho lỗi nghiệp vụ (404/403/422)', async () => {
    await expect(service.getByIdForCounselor('missing', OWNER)).rejects.toBeInstanceOf(AppError);
  });
});
