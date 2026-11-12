/**
 * Integration test cho cursor pagination trên `chat_threads`.
 *
 * `chat_threads.last_message_at` là **nullable** — đó là trạng thái mặc định
 * của mọi thread mới (chưa có tin nhắn nào). Trên MSSQL, `ORDER BY
 * last_message_at DESC` đặt NULL **cuối** bảng, nên điều kiện keyset
 * `last_message_at < value` bỏ sót các row NULL (`NULL < x` → UNKNOWN).
 *
 * Hậu quả nếu không có nhánh `IS NULL`: một counselor có thread mới (chưa có
 * tin nhắn) **không bao giờ** thấy thread đó, dù lật trang bao nhiêu.
 *
 * Test ở đây bảo vệ đúng hành vi đó.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, or } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { decodeCursor } from '../../src/core/http/cursor.js';
import { chatThreads } from '../../src/database/drizzle/schema.js';
import {
  ChatService,
  CHAT_CURSOR_SCOPE,
} from '../../src/modules/chat/domain/chatService.js';

describe('chat threads — cursor pagination', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  const CLIENT = 'u-ct-test-client';
  const COUNSELOR = 'u-ct-test-counselor';

  async function cleanup() {
    const db = await getDb();
    await db.delete(chatThreads).where(
      or(eq(chatThreads.clientId, CLIENT), eq(chatThreads.counselorId, COUNSELOR)),
    );
    await db.execute(
      `DELETE FROM users WHERE id IN ('${CLIENT}', '${COUNSELOR}')`,
    );
  }

  async function seedUser(id: string, role: string) {
    const db = await getDb();
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${id}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${id}', GETDATE(), GETDATE(), '${id}@test.local', 'x', '${id}', 'Test 1', CONCAT('@', REPLACE('${id}', '-', '')), '${role}')`,
    );
  }

  /**
   * Thread mới (chưa có tin nhắn) → `last_message_at` NULL.
   * Thread có tin nhắn → `last_message_at` khác NULL.
   */
  async function seedThreads() {
    const db = await getDb();
    await seedUser(CLIENT, 'client');
    await seedUser(COUNSELOR, 'therapist');

    await db.insert(chatThreads).values([
      {
        id: 'ct-test-null-a',
        clientId: CLIENT,
        counselorId: COUNSELOR,
        kind: 'care',
        clientAlias: 'AN-01',
        lastMessageAt: null,
      },
      {
        id: 'ct-test-null-b',
        clientId: CLIENT,
        counselorId: COUNSELOR,
        kind: 'care',
        clientAlias: 'AN-02',
        lastMessageAt: null,
      },
      {
        id: 'ct-test-msg',
        clientId: CLIENT,
        counselorId: COUNSELOR,
        kind: 'care',
        clientAlias: 'AN-03',
        lastMessageAt: '2026-10-01 08:00:00.1234567',
      },
    ]);
  }

  it('thread có last_message_at NULL vẫn được lấy ở trang sau', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedThreads();
      const service = new ChatService(db);

      // Trang đầu lấy 1 row → phải còn nextCursor.
      const page1 = await service.listThreads(COUNSELOR, 'counselor', null, 1);
      expect(page1.threads).toHaveLength(1);
      expect(page1.nextCursor).not.toBeNull();

      // Trang 2 phải chứa các thread NULL — nếu không thì chúng bị bỏ sót
      // vĩnh viễn và người dùng không bao giờ thấy thread mới.
      const page2 = await service.listThreads(
        COUNSELOR,
        'counselor',
        decodeCursor(page1.nextCursor ?? undefined, CHAT_CURSOR_SCOPE),
        10,
      );
      const ids = page2.threads.map((t) => t.id);
      expect(ids).toContain('ct-test-null-a');
      expect(ids).toContain('ct-test-null-b');
    } finally {
      await cleanup();
    }
  });

  it('phân trang qua nhiều trang không bỏ sót và không lặp row', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedThreads();
      const service = new ChatService(db);

      const seen: string[] = [];
      let cursor = null;
      // Lặp tối đa 10 lần — đủ để duyệt hết 3 thread với page size 1.
      for (let i = 0; i < 10; i++) {
        const page = await service.listThreads(COUNSELOR, 'counselor', cursor, 1);
        seen.push(...page.threads.map((t) => t.id));
        if (!page.nextCursor) break;
        cursor = decodeCursor(page.nextCursor, CHAT_CURSOR_SCOPE);
      }

      expect(seen).toHaveLength(3);
      expect(new Set(seen).size).toBe(3);
      expect(seen).toContain('ct-test-null-a');
      expect(seen).toContain('ct-test-null-b');
      expect(seen).toContain('ct-test-msg');
    } finally {
      await cleanup();
    }
  });
});
