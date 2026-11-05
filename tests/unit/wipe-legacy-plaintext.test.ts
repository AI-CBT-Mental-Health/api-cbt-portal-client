/**
 * Unit test cho phần "thuần" của `chat:wipe-plaintext`.
 *
 * Không cần DB, không cần TTY: chỉ test 2 helper được export từ CLI:
 * - `buildWipeSummary(rows)` — dựng tóm tắt + cap 5 message gần nhất.
 * - `assertConfirmation(input)` — kiểm tra chuỗi xác nhận.
 */
import { describe, expect, it } from 'vitest';

import {
  assertConfirmation,
  buildWipeSummary,
  CONFIRMATION_WORD,
  RECENT_PREVIEW_LIMIT,
  type WipeThreadRow,
} from '../../src/database/cli/wipe-legacy-plaintext-chat.js';

function makeRow(overrides: Partial<WipeThreadRow> = {}): WipeThreadRow {
  return {
    threadId: 'ct-1',
    messagesWithBody: 0,
    encryptedMessages: 0,
    recent: [],
    ...overrides,
  };
}

describe('assertConfirmation — chỉ nhận đúng chữ "WIPE"', () => {
  it('chấp nhận đúng "WIPE"', () => {
    expect(assertConfirmation('WIPE')).toBe(true);
  });

  it('từ chối chuỗi rỗng', () => {
    expect(assertConfirmation('')).toBe(false);
  });

  it('từ chối chữ thường "wipe"', () => {
    expect(assertConfirmation('wipe')).toBe(false);
  });

  it('từ chối "WIPE " (có khoảng trắng thừa)', () => {
    expect(assertConfirmation('WIPE ')).toBe(false);
  });

  it('từ chối "YES"', () => {
    expect(assertConfirmation('YES')).toBe(false);
  });

  it('từ chối "WIPE\\n" (newline) — không trim', () => {
    expect(assertConfirmation('WIPE\n')).toBe(false);
  });

  it('hằng xác nhận là "WIPE"', () => {
    expect(CONFIRMATION_WORD).toBe('WIPE');
  });
});

describe('buildWipeSummary — số liệu tóm tắt', () => {
  it('đếm thread bị ảnh hưởng = thread có ít nhất 1 message plaintext', () => {
    const summary = buildWipeSummary([
      makeRow({ threadId: 'ct-a', messagesWithBody: 3 }),
      makeRow({ threadId: 'ct-b', messagesWithBody: 0 }),
      makeRow({ threadId: 'ct-c', messagesWithBody: 1 }),
    ]);

    expect(summary.threads).toBe(2);
    expect(summary.threadsInScope).toBe(3);
  });

  it('tổng messagesWithBody và encryptedMessages', () => {
    const summary = buildWipeSummary([
      makeRow({ threadId: 'ct-a', messagesWithBody: 3, encryptedMessages: 1 }),
      makeRow({ threadId: 'ct-b', messagesWithBody: 2, encryptedMessages: 5 }),
    ]);

    expect(summary.messagesWithBody).toBe(5);
    expect(summary.encryptedMessages).toBe(6);
  });

  it('mảng rỗng → toàn 0', () => {
    const summary = buildWipeSummary([]);
    expect(summary.threads).toBe(0);
    expect(summary.threadsInScope).toBe(0);
    expect(summary.messagesWithBody).toBe(0);
    expect(summary.encryptedMessages).toBe(0);
    expect(summary.recent).toEqual([]);
  });
});

describe('buildWipeSummary — preview 5 message gần nhất', () => {
  it('cap tối đa 5 message', () => {
    const rows = [
      makeRow({
        threadId: 'ct-a',
        messagesWithBody: 8,
        recent: Array.from({ length: 8 }, (_, i) => ({
          id: `msg-${i}`,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        })),
      }),
    ];

    const summary = buildWipeSummary(rows);
    expect(RECENT_PREVIEW_LIMIT).toBe(5);
    expect(summary.recent).toHaveLength(5);
  });

  it('sắp xếp giảm dần theo timestamp (mới nhất trước)', () => {
    const rows = [
      makeRow({
        threadId: 'ct-a',
        messagesWithBody: 3,
        recent: [
          { id: 'msg-old', createdAt: '2026-01-01T00:00:00.000Z' },
          { id: 'msg-new', createdAt: '2026-01-03T00:00:00.000Z' },
          { id: 'msg-mid', createdAt: '2026-01-02T00:00:00.000Z' },
        ],
      }),
    ];

    const summary = buildWipeSummary(rows);
    expect(summary.recent.map((r) => r.id)).toEqual(['msg-new', 'msg-mid', 'msg-old']);
  });

  it('gộp recent từ nhiều thread rồi mới cap 5', () => {
    const rows = [
      makeRow({
        threadId: 'ct-a',
        messagesWithBody: 1,
        recent: [
          { id: 'a-1', createdAt: '2026-01-01T00:00:00.000Z' },
          { id: 'a-2', createdAt: '2026-01-04T00:00:00.000Z' },
        ],
      }),
      makeRow({
        threadId: 'ct-b',
        messagesWithBody: 1,
        recent: [
          { id: 'b-1', createdAt: '2026-01-05T00:00:00.000Z' },
          { id: 'b-2', createdAt: '2026-01-02T00:00:00.000Z' },
        ],
      }),
    ];

    const summary = buildWipeSummary(rows);
    expect(summary.recent).toHaveLength(4);
    expect(summary.recent.map((r) => r.id)).toEqual(['b-1', 'a-2', 'b-2', 'a-1']);
  });
});
