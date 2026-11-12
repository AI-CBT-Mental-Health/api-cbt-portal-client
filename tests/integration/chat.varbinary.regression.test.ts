/**
 * Regression test — lỗi insert `chat_messages` fail với `varbinary` NULL.
 *
 * ## Bug
 *
 * `ChatService.saveMessage()` (plaintext) insert:
 *
 * ```ts
 * ciphertext: null,
 * nonce: null,
 * ```
 *
 * Driver `node-mssql` suy luận kiểu param từ **giá trị JS**: `null` →
 * `NVarChar`. MSSQL từ chối implicit conversion:
 *
 * > Implicit conversion from data type nvarchar to varbinary is not allowed.
 *
 * → **Mọi tin nhắn plaintext đều không lưu được** → chat không hoạt động.
 *
 * `sqlcmd`/raw SQL insert `NULL` literal thì OK — chỉ hỏng khi đi qua
 * driver với param kiểu NVARCHAR.
 *
 * ## Cách sửa
 *
 * Bỏ hẳn field `varbinary` khỏi object `values()` (không truyền `undefined`
 * cũng được) → Drizzle emit `default` → KHÔNG có param → insert OK.
 *
 * Hoặc truyền `sql`NULL`` → cũng OK.
 *
 * ## Vì sao test này ở mức integration
 *
 * Bug nằm ở **tầng driver + DB**, không phải logic thuần — unit test không
 * bắt được. Cần MSSQL thật để tái hiện đúng lỗi implicit conversion.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { chatMessages, chatThreads, users } from '../../src/database/drizzle/schema.js';
import { ChatService } from '../../src/modules/chat/domain/chatService.js';

const CLIENT_ID = 'u-chat-regr-client';
const COUNSELOR_ID = 'u-chat-regr-counselor';
const THREAD_ID = 'ct-chat-regression';

describe('chat_messages — insert varbinary NULL (regression)', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    await seedFixtures();
  });

  afterAll(async () => {
    await cleanupFixtures();
    await closeDatabase();
  });

  async function seedFixtures(): Promise<void> {
    const db = await getDb();
    await cleanupFixtures();
    const now = new Date().toISOString();

    await db.insert(users).values([
      {
        id: CLIENT_ID,
        email: 'chat-regr-client@cbt.local',
        passwordHash: 'x',
        fullName: 'Chat Regression Client',
        nickname: 'Test 1',
        uniqueCode: '@chat-regression--1x',
        role: 'client',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: COUNSELOR_ID,
        email: 'chat-regr-counselor@cbt.local',
        passwordHash: 'x',
        fullName: 'Chat Regression Counselor',
        nickname: 'Test 2',
        uniqueCode: '@chat-regression--2x',
        role: 'therapist',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(chatThreads).values({
      id: THREAD_ID,
      clientId: CLIENT_ID,
      counselorId: COUNSELOR_ID,
      supervisorId: null,
      kind: 'care',
      clientAlias: 'REGR',
      lastMessageAt: null,
      clientUnreadCount: 0,
      counselorUnreadCount: 0,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  async function cleanupFixtures(): Promise<void> {
    const db = await getDb();
    await db.delete(chatMessages).where(eq(chatMessages.threadId, THREAD_ID));
    await db.delete(chatThreads).where(eq(chatThreads.id, THREAD_ID));
    await db.delete(users).where(eq(users.id, CLIENT_ID));
    await db.delete(users).where(eq(users.id, COUNSELOR_ID));
  }

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  /**
   * Bug chính: message **plaintext** phải insert được.
   *
   * `saveMessage` gán `ciphertext: null` + `nonce: null` → driver gửi
   * NVARCHAR → MSSQL fail implicit conversion.
   */
  it('saveMessage (plaintext) insert được — ciphertext/nonce NULL không được gây lỗi', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new ChatService(db);

    const thread = await service.assertCanMessage(THREAD_ID, COUNSELOR_ID);

    // Không `await expect(...).resolves` — lỗi driver sẽ throw ra đây.
    const message = await service.saveMessage(thread, COUNSELOR_ID, 'Xin chào bác sĩ');

    expect(message.id).toMatch(/^cm-/);
    expect(message.body).toBe('Xin chào bác sĩ');
    expect(message.senderRole).toBe('counselor');
    expect(message.ciphertext).toBeNull();
    expect(message.nonce).toBeNull();

    // Đọc lại từ DB để chắc row thật sự tồn tại.
    const rows = await db.select().from(chatMessages).where(eq(chatMessages.id, message.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body).toBe('Xin chào bác sĩ');
    // Cột `varbinary` phải NULL (không phải chuỗi rỗng / 0 byte).
    expect(rows[0]?.ciphertext).toBeNull();
    expect(rows[0]?.nonce).toBeNull();
  });

  /**
   * Message **encrypted** phải insert được (Buffer thật → VARBINARY).
   *
   * Nhánh này luôn gán Buffer nên không dính bug — nhưng assert lại để
   * chắc bản sửa không làm hỏng nhánh mã hoá.
   */
  it('saveEncryptedMessage (E2E) insert được — ciphertext/nonce là Buffer thật', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new ChatService(db);

    const thread = await service.assertCanMessage(THREAD_ID, COUNSELOR_ID);

    const message = await service.saveEncryptedMessage(
      thread,
      COUNSELOR_ID,
      {
        ciphertext: Buffer.alloc(64, 1),
        nonce: Buffer.alloc(24, 2),
        senderPubkeyId: 'pk-regr',
        signature: Buffer.alloc(64, 3),
      },
      'cmi-regr-1',
    );

    expect(message.ciphertext).toBeInstanceOf(Buffer);
    expect(message.nonce).toBeInstanceOf(Buffer);

    const rows = await db.select().from(chatMessages).where(eq(chatMessages.id, message.id));
    expect(rows).toHaveLength(1);
    expect(Buffer.from(rows[0]!.ciphertext as Buffer)).toHaveLength(64);
    expect(Buffer.from(rows[0]!.nonce as Buffer)).toHaveLength(24);
  });
});
