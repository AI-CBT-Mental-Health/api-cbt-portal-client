/**
 * Unit test cho chốt chặn "seed chỉ chạy khi DB rỗng".
 *
 * ## Vì sao test này tồn tại
 *
 * `runSeeds` trước đây gọi `clearAllTables()` ở đầu → `npm run seed`
 * âm thầm xoá sạch dữ liệu dev. Đã có 1 lần dev mất toàn bộ dữ liệu
 * vì lý do này. Nay:
 *  - `npm run seed` clear trước bằng npm script,
 *  - `runSeeds`/`assertReadyToSeed` TỪ CHỐI chạy nếu DB còn dữ liệu.
 *
 * Test bảo vệ 2 thứ:
 *  1. Phần thuần — `buildNotEmptyDbMessage` dựng đúng message (tiếng Việt,
 *     cap 5 bảng, tổng số dòng, thứ tự ổn định).
 *  2. Phần hành vi — guard được gọi TRƯỚC mọi INSERT. Vì `runSeeds` kéo
 *     theo cả media generator + bcrypt + fixture (không mock được), ta
 *     test `assertReadyToSeed` (được export riêng, là statement đầu tiên
 *     của `runSeeds`) với db giả, rồi assert chạy `runSeeds` cũng fail
 *     ở đúng chỗ đó (không insert gì).
 */
import { describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/database/db.js';
import {
  buildNotEmptyDbMessage,
  NON_EMPTY_TABLE_PREVIEW_LIMIT,
  type NonEmptyTable,
} from '../../src/database/cli/db-clear.js';

/** Tạo 1 bảng "còn dữ liệu". */
function table(schema: string, table: string, rows: number): NonEmptyTable {
  return { schema, table, rows };
}

/**
 * Db giả cho `assertDatabaseEmpty`.
 *
 * `db.execute` được gọi 2 lần:
 *  1. Liệt kê bảng ứng dụng (information_schema) → trả danh sách bảng.
 *  2. Đếm dòng (1 query UNION ALL) → trả số dòng từng bảng.
 *
 * `rawRows()` đọc `result.recordset` (xem `src/database/drizzle/mssqlResult.ts`).
 */
function makeFakeDb(input: {
  tables: Array<{ TABLE_SCHEMA: string; TABLE_NAME: string }>;
  counts: Array<{ SCHEMA_NAME: string; TABLE_NAME: string; ROW_COUNT: number }>;
}) {
  const execute = vi.fn((query: unknown) => {
    const text = JSON.stringify(query);
    if (text.includes('information_schema')) {
      return Promise.resolve({ recordset: input.tables });
    }
    return Promise.resolve({ recordset: input.counts });
  });
  return { execute } as unknown as Db;
}

describe('buildNotEmptyDbMessage — format message', () => {
  it('mảng rỗng → vẫn dựng được message (guard thực tế sẽ không gọi)', () => {
    const message = buildNotEmptyDbMessage({ nonEmpty: [], totalRows: 0 });
    expect(message).toContain('DB chưa rỗng');
    expect(message).toContain('npm run db:clear');
    expect(message).toContain('npm run seed');
  });

  it('1 bảng → nêu đúng tên bảng và số dòng', () => {
    const message = buildNotEmptyDbMessage({
      nonEmpty: [table('dbo', 'chat_messages', 10)],
      totalRows: 10,
    });

    expect(message).toContain('Còn 1 bảng có dữ liệu');
    expect(message).toContain('dbo.chat_messages (10 dòng)');
    expect(message).toContain('tổng 10 dòng');
    expect(message).not.toContain('bảng khác');
  });

  it('7 bảng → nêu 5 bảng đầu rồi "... và 2 bảng khác"', () => {
    const nonEmpty: NonEmptyTable[] = [
      table('dbo', 't1', 1),
      table('dbo', 't2', 2),
      table('dbo', 't3', 3),
      table('dbo', 't4', 4),
      table('dbo', 't5', 5),
      table('dbo', 't6', 6),
      table('dbo', 't7', 7),
    ];

    const message = buildNotEmptyDbMessage({ nonEmpty, totalRows: 28 });

    expect(message).toContain('Còn 7 bảng có dữ liệu');
    expect(message).toContain('dbo.t5 (5 dòng)');
    expect(message).not.toContain('dbo.t6');
    expect(message).not.toContain('dbo.t7');
    expect(message).toContain('... và 2 bảng khác');
    expect(message).toContain('tổng 28 dòng');
  });

  it('cap preview đúng 5 bảng', () => {
    expect(NON_EMPTY_TABLE_PREVIEW_LIMIT).toBe(5);
  });

  it('5 bảng → không có phần "... và N bảng khác"', () => {
    const nonEmpty = Array.from({ length: 5 }, (_, i) => table('dbo', `t${i + 1}`, i + 1));
    const message = buildNotEmptyDbMessage({ nonEmpty, totalRows: 15 });

    expect(message).toContain('dbo.t5 (5 dòng)');
    expect(message).not.toContain('bảng khác');
  });

  it('tổng số dòng xuất hiện trong message', () => {
    const message = buildNotEmptyDbMessage({
      nonEmpty: [table('dbo', 'a', 3), table('archive', 'b', 4)],
      totalRows: 7,
    });

    expect(message).toContain('tổng 7 dòng');
  });
});

describe('buildNotEmptyDbMessage — thứ tự bảng ổn định', () => {
  it('cùng 1 tập bảng → cùng 1 message (không phụ thuộc thứ tự input)', () => {
    const a = buildNotEmptyDbMessage({
      nonEmpty: [table('dbo', 'users', 1), table('archive', 'alerts', 2)],
      totalRows: 3,
    });
    const b = buildNotEmptyDbMessage({
      nonEmpty: [table('archive', 'alerts', 2), table('dbo', 'users', 1)],
      totalRows: 3,
    });

    expect(a).toBe(b);
    // Theo schema → table: `archive` < `dbo`.
    expect(a.indexOf('archive.alerts')).toBeLessThan(a.indexOf('dbo.users'));
  });
});

describe('assertReadyToSeed — guard chạy trước mọi insert', () => {
  it('DB rỗng → guard pass, không throw', async () => {
    const { assertReadyToSeed } = await import('../../src/database/seeds/run-seeds.js');
    const db = makeFakeDb({
      tables: [
        { TABLE_SCHEMA: 'dbo', TABLE_NAME: 'users' },
        { TABLE_SCHEMA: 'dbo', TABLE_NAME: 'chat_messages' },
      ],
      counts: [
        { SCHEMA_NAME: 'dbo', TABLE_NAME: 'users', ROW_COUNT: 0 },
        { SCHEMA_NAME: 'dbo', TABLE_NAME: 'chat_messages', ROW_COUNT: 0 },
      ],
    });

    await expect(assertReadyToSeed(db)).resolves.toBeUndefined();
  });

  it('DB còn dữ liệu → throw, KHÔNG có lệnh INSERT nào chạy', async () => {
    const { assertReadyToSeed } = await import('../../src/database/seeds/run-seeds.js');
    const execute = vi.fn((query: unknown) => {
      const text = JSON.stringify(query);
      if (text.includes('information_schema')) {
        return Promise.resolve({
          recordset: [{ TABLE_SCHEMA: 'dbo', TABLE_NAME: 'chat_messages' }],
        });
      }
      return Promise.resolve({
        recordset: [{ SCHEMA_NAME: 'dbo', TABLE_NAME: 'chat_messages', ROW_COUNT: 10 }],
      });
    });
    const db = { execute } as unknown as Db;

    await expect(assertReadyToSeed(db)).rejects.toThrow(/DB chưa rỗng/);
    await expect(assertReadyToSeed(db)).rejects.toThrow(/dbo\.chat_messages \(10 dòng\)/);

    // Chỉ có SELECT, không có INSERT.
    const queries = execute.mock.calls.map((c) => JSON.stringify(c[0]));
    expect(queries.every((q) => !q.toUpperCase().includes('INSERT'))).toBe(true);
  });

  it('runSeeds fail ở guard và KHÔNG insert gì khi DB còn dữ liệu', async () => {
    // `runSeeds` kéo theo media generator (network) + bcrypt + fixture — quá
    // nặng để chạy trọn vẹn trong unit test. Test này chứng minh điểm mấu
    // chốt: với DB còn dữ liệu, `runSeeds` FAIL ở guard (chứ không phải ở
    // giữa chừng sau khi đã insert vài bảng).
    const { runSeeds } = await import('../../src/database/seeds/run-seeds.js');
    const execute = vi.fn((query: unknown) => {
      const text = JSON.stringify(query);
      if (text.includes('information_schema')) {
        return Promise.resolve({ recordset: [{ TABLE_SCHEMA: 'dbo', TABLE_NAME: 'users' }] });
      }
      return Promise.resolve({
        recordset: [{ SCHEMA_NAME: 'dbo', TABLE_NAME: 'users', ROW_COUNT: 3 }],
      });
    });
    const insert = vi.fn();
    const db = { execute, insert } as unknown as Db;

    await expect(runSeeds(db)).rejects.toThrow(/DB chưa rỗng/);
    expect(insert).not.toHaveBeenCalled();
  });
});
