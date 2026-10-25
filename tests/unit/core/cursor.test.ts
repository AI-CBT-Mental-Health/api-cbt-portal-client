/**
 * Unit test cho cursor pagination helper.
 *
 * Cursor là **keyset** (khóa sắp xếp), không phải offset — test ở đây bảo vệ
 * các lỗi đã xảy ra thật:
 *  1. **Row NULL bị bỏ sót** khi sort DESC (NULL nằm cuối trên MSSQL).
 *  2. **Độ chính xác sub-millisecond** — cột `datetime2(7)` so sánh phải
 *     tuyệt đối, không qua JS `Date` (chỉ giữ milli-giây).
 *  3. **Cursor hỏng / sai scope** phải bị bỏ qua (trả `null`), không ném lỗi.
 */
import { describe, expect, it } from 'vitest';
import { MsSqlDialect } from 'drizzle-orm/mssql-core';

import {
  cursorCondition,
  datetimeSortKey,
  decodeCursor,
  encodeCursor,
  type CursorPayload,
} from '../../../src/core/http/cursor.js';
import { alerts, users } from '../../../src/database/drizzle/schema.js';

const SCOPE = 'alerts';

function datetimeCursor(value: string | null, id: string): CursorPayload {
  return { value, id, kind: 'datetime', scope: SCOPE };
}

function textCursor(value: string | null, id: string): CursorPayload {
  return { value, id, kind: 'text', scope: SCOPE };
}

describe('encodeCursor / decodeCursor', () => {
  it('round-trip giữ nguyên value + id + kind + scope', () => {
    const encoded = encodeCursor(datetimeCursor('2026-10-25 08:30:00.1234567', 'al-1'));
    expect(decodeCursor(encoded, SCOPE)).toEqual({
      value: '2026-10-25 08:30:00.1234567',
      id: 'al-1',
      kind: 'datetime',
      scope: SCOPE,
    });
  });

  it('round-trip với value = null (đoạn NULL của DESC)', () => {
    const encoded = encodeCursor(datetimeCursor(null, 'al-1'));
    expect(decodeCursor(encoded, SCOPE)).toEqual({
      value: null,
      id: 'al-1',
      kind: 'datetime',
      scope: SCOPE,
    });
  });

  it('cursor là chuỗi base64url — an toàn cho query string', () => {
    const encoded = encodeCursor(textCursor('a/b+c=', 'al-1'));
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain('=');
  });

  it('cursor thiếu / rỗng → null (lấy trang đầu)', () => {
    expect(decodeCursor(undefined, SCOPE)).toBeNull();
    expect(decodeCursor(null, SCOPE)).toBeNull();
    expect(decodeCursor('', SCOPE)).toBeNull();
  });

  it('cursor hỏng → null, KHÔNG ném lỗi', () => {
    expect(decodeCursor('not-a-cursor', SCOPE)).toBeNull();
    expect(decodeCursor('eyJmb28iOiJiYXIifQ', SCOPE)).toBeNull();
    expect(
      decodeCursor(Buffer.from('"just-a-string"').toString('base64url'), SCOPE),
    ).toBeNull();
  });

  it('cursor thiếu id → null', () => {
    const bad = Buffer.from(JSON.stringify({ value: 'x' }), 'utf8').toString('base64url');
    expect(decodeCursor(bad, SCOPE)).toBeNull();
  });

  it('cursor của endpoint khác → null (scope lệch)', () => {
    const encoded = encodeCursor(datetimeCursor('2026-10-25 08:30:00.1234567', 'al-1'));
    expect(decodeCursor(encoded, 'clients')).toBeNull();
    expect(decodeCursor(encoded, SCOPE)).not.toBeNull();
  });

  it('value sai nghĩa (không phải ngày giờ) → null, không để tới tầng DB', () => {
    const bad = encodeCursor(datetimeCursor('not-a-real-date', 'al-1'));
    expect(decodeCursor(bad, SCOPE)).toBeNull();
  });

  it('kind lạ → null', () => {
    const bad = Buffer.from(
      JSON.stringify({ value: 'x', id: 'al-1', kind: 'number', scope: SCOPE }),
      'utf8',
    ).toString('base64url');
    expect(decodeCursor(bad, SCOPE)).toBeNull();
  });
});

describe('cursorCondition', () => {
  it('không có cursor → undefined (không lọc)', () => {
    expect(cursorCondition(alerts.createdAt, 'desc', alerts.id, null)).toBeUndefined();
  });
});

/**
 * Render SQL thực tế để kiểm chứng điều kiện — `toBeDefined()` không bảo vệ
 * được khỏi bug "thiếu nhánh NULL" (row NULL bị bỏ sót khi DESC).
 */
function renderSql(condition: unknown): string {
  const dialect = new MsSqlDialect();
  const query = dialect.sqlToQuery(
    condition as Parameters<typeof dialect.sqlToQuery>[0],
  );
  return query.sql;
}

describe('cursorCondition — SQL thực tế', () => {
  it('DESC có nhánh IS NULL (row NULL không bị bỏ sót)', () => {
    const sql = renderSql(
      cursorCondition(
        alerts.createdAt,
        'desc',
        alerts.id,
        datetimeCursor('2026-10-25 08:30:00.1234567', 'al-1'),
      ),
    );
    expect(sql).toContain('[created_at] < ');
    expect(sql).toContain('[created_at] is null');
    expect(sql).toContain('[id] < ');
  });

  it('ASC không có nhánh IS NULL (NULL nằm đầu, không cần lấy khi đang ở giá trị thật)', () => {
    const sql = renderSql(
      cursorCondition(
        alerts.createdAt,
        'asc',
        alerts.id,
        datetimeCursor('2026-10-25 08:30:00.1234567', 'al-1'),
      ),
    );
    expect(sql).toContain('[created_at] > ');
    expect(sql).not.toContain('[created_at] is null');
  });

  it('value = null → chỉ lọc IS NULL + tie-breaker (không so sánh giá trị)', () => {
    const sql = renderSql(
      cursorCondition(alerts.createdAt, 'desc', alerts.id, datetimeCursor(null, 'al-1')),
    );
    expect(sql).toContain('[created_at] is null');
    expect(sql).toContain('[id] < ');
    expect(sql).not.toContain('[created_at] < ');
  });

  it('kind=datetime → CAST giá trị về datetime2 (so sánh chính xác 100ns)', () => {
    const sql = renderSql(
      cursorCondition(
        alerts.createdAt,
        'desc',
        alerts.id,
        datetimeCursor('2026-10-25 08:30:00.1234567', 'al-1'),
      ),
    );
    expect(sql).toContain('CAST(');
    expect(sql).toContain('AS datetime2(7)');
  });

  it('kind=text → so sánh trực tiếp, không CAST datetime', () => {
    const sql = renderSql(
      cursorCondition(users.fullName, 'asc', users.id, textCursor('Nguyễn Văn A', 'u-1')),
    );
    expect(sql).not.toContain('datetime2');
    expect(sql).toContain('[full_name] > ');
  });
});

describe('datetimeSortKey', () => {
  it('render ra CONVERT(varchar(30), col, 121) — giữ trọn 7 chữ số phân số', () => {
    const sql = renderSql(datetimeSortKey(alerts.createdAt));
    expect(sql).toContain('CONVERT(varchar(30)');
    expect(sql).toContain('121');
    expect(sql).toContain('[created_at]');
  });
});
