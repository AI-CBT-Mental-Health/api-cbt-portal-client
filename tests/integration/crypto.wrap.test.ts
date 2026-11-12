/**
 * Integration test — multi-recipient E2E wrap (envelope v2) + công bố escrow.
 *
 * Phạm vi:
 * 1. `saveWraps` lưu wrap cho từng người nhận.
 * 2. **QUY TẮC BẢO MẬT**: `getWrapForRecipient` / `getWrapsForCaller` CHỈ trả
 *    wrap của chính người gọi — không bao giờ lộ wrap của user khác.
 * 3. `readWrapForCaller` ném FORBIDDEN khi người gọi không có wrap.
 * 4. `findInvalidWrapTargets` phát hiện wrap trỏ sai public key (IDOR).
 * 5. `resolveRecipients` trả 2 thành viên + supervisor ACTIVE, loại admin.
 * 6. `EscrowDisclosureService.accept` idempotent + ghi audit.
 *
 * Cần MSSQL container + migration `20261105104815_chat_message_keys` đã chạy.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import {
  auditLogs,
  chatMessageKeys,
  chatMessages,
  chatThreads,
  clientProfiles,
  supervisorCounselor,
  users,
} from '../../src/database/drizzle/schema.js';
import { MessageKeyService } from '../../src/modules/crypto/application/messageKeyService.js';
import { EscrowDisclosureService } from '../../src/modules/crypto/application/escrowDisclosureService.js';
import { ERROR_CODES } from '../../src/core/errors/AppError.js';

const CLIENT_ID = 'u-wrap-client';
const COUNSELOR_ID = 'u-wrap-counselor';
const SUPERVISOR_ID = 'u-wrap-supervisor';
const ADMIN_ID = 'u-wrap-admin';
const OUTSIDER_ID = 'u-wrap-outsider';

const THREAD_ID = 'ct-wrap-1';
const MESSAGE_ID = 'cm-wrap-1';

const EPHEMERAL = Buffer.alloc(32, 1);
const NONCE = Buffer.alloc(24, 2);
const WRAPPED = Buffer.alloc(48, 3);

describe('messageKeyService — wrap multi-recipient (envelope v2)', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    await seed();
  });

  afterAll(async () => {
    await cleanup();
    await closeDatabase();
  });

  async function seed(): Promise<void> {
    const db = await getDb();
    const now = new Date().toISOString();
    await cleanup();

    await db.insert(users).values([
      {
        id: CLIENT_ID,
        email: 'wrap-client@cbt.local',
        passwordHash: 'x',
        fullName: 'Wrap Client',
        nickname: 'Test 1',
        uniqueCode: '@wrap-client-1x',
        role: 'client',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: COUNSELOR_ID,
        email: 'wrap-counselor@cbt.local',
        passwordHash: 'x',
        fullName: 'Wrap Counselor',
        nickname: 'Test 2',
        uniqueCode: '@wrap-counselor-2x',
        role: 'therapist',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: SUPERVISOR_ID,
        email: 'wrap-supervisor@cbt.local',
        passwordHash: 'x',
        fullName: 'Wrap Supervisor',
        nickname: 'Test 3',
        uniqueCode: '@wrap-supervisor-3x',
        role: 'supervisor',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: ADMIN_ID,
        email: 'wrap-admin@cbt.local',
        passwordHash: 'x',
        fullName: 'Wrap Admin',
        nickname: 'Test 4',
        uniqueCode: '@wrap-admin-4x',
        role: 'admin',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: OUTSIDER_ID,
        email: 'wrap-outsider@cbt.local',
        passwordHash: 'x',
        fullName: 'Wrap Outsider',
        nickname: 'Test 5',
        uniqueCode: '@wrap-outsider-5x',
        role: 'therapist',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(clientProfiles).values({
      id: 'cp-wrap-1',
      userId: CLIENT_ID,
      anonCode: 'WRAP01',
      status: 'active',
      assignedCounselorId: COUNSELOR_ID,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(supervisorCounselor).values({
      id: 'sc-wrap-1',
      supervisorId: SUPERVISOR_ID,
      counselorId: COUNSELOR_ID,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(chatThreads).values({
      id: THREAD_ID,
      clientId: CLIENT_ID,
      counselorId: COUNSELOR_ID,
      supervisorId: null,
      kind: 'care',
      clientAlias: 'WRA1',
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(chatMessages).values({
      id: MESSAGE_ID,
      threadId: THREAD_ID,
      senderId: CLIENT_ID,
      senderRole: 'client',
      body: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  async function cleanup(): Promise<void> {
    const db = await getDb();
    await db.delete(auditLogs).where(eq(auditLogs.entityId, MESSAGE_ID));
    await db.delete(chatMessageKeys).where(eq(chatMessageKeys.messageId, MESSAGE_ID));
    await db.delete(chatMessages).where(eq(chatMessages.id, MESSAGE_ID));
    await db.delete(chatThreads).where(eq(chatThreads.id, THREAD_ID));
    await db.delete(supervisorCounselor).where(eq(supervisorCounselor.id, 'sc-wrap-1'));
    await db.delete(clientProfiles).where(eq(clientProfiles.id, 'cp-wrap-1'));
    await db.delete(users).where(and(eq(users.id, CLIENT_ID)));
    await db.delete(users).where(eq(users.id, COUNSELOR_ID));
    await db.delete(users).where(eq(users.id, SUPERVISOR_ID));
    await db.delete(users).where(eq(users.id, ADMIN_ID));
    await db.delete(users).where(eq(users.id, OUTSIDER_ID));
  }

  function wrapPayload(recipientUserId: string) {
    return {
      recipientUserId,
      recipientPubkeyId: `uek-${recipientUserId}`,
      ephemeralPubkey: EPHEMERAL.toString('base64'),
      nonce: NONCE.toString('base64'),
      wrappedKey: WRAPPED.toString('base64'),
    };
  }

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  it('saveWraps lưu 1 row cho mỗi người nhận', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();

    const count = await service.saveWraps(MESSAGE_ID, [
      wrapPayload(CLIENT_ID),
      wrapPayload(COUNSELOR_ID),
      wrapPayload(SUPERVISOR_ID),
    ]);

    expect(count).toBe(3);
    const rows = await db
      .select()
      .from(chatMessageKeys)
      .where(eq(chatMessageKeys.messageId, MESSAGE_ID));
    expect(rows).toHaveLength(3);
  });

  it('saveWraps loại wrap trùng recipientUserId (giữ row đầu)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();

    const count = await service.saveWraps(MESSAGE_ID, [
      wrapPayload(CLIENT_ID),
      wrapPayload(CLIENT_ID),
      wrapPayload(COUNSELOR_ID),
    ]);

    expect(count).toBe(2);
  });

  it('getWrapForRecipient CHỈ trả wrap của chính người nhận', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();
    await service.saveWraps(MESSAGE_ID, [wrapPayload(CLIENT_ID), wrapPayload(COUNSELOR_ID)]);

    const mine = await service.getWrapForRecipient(MESSAGE_ID, CLIENT_ID);
    expect(mine).not.toBeNull();
    expect(mine!.recipientUserId).toBe(CLIENT_ID);
    expect(mine!.wrappedKey.equals(WRAPPED)).toBe(true);

    // Không có wrap cho người ngoài → null (KHÔNG rò wrap của người khác).
    const theirs = await service.getWrapForRecipient(MESSAGE_ID, OUTSIDER_ID);
    expect(theirs).toBeNull();

    // Admin cũng KHÔNG có quyền đọc wrap của người khác.
    const admin = await service.getWrapForRecipient(MESSAGE_ID, ADMIN_ID);
    expect(admin).toBeNull();
  });

  it('getWrapsForCaller chỉ trả wrap của người gọi, lọc theo nhiều message', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();
    await service.saveWraps(MESSAGE_ID, [wrapPayload(CLIENT_ID), wrapPayload(COUNSELOR_ID)]);

    const map = await service.getWrapsForCaller([MESSAGE_ID], CLIENT_ID);
    expect(map.size).toBe(1);
    expect(map.get(MESSAGE_ID)?.recipientUserId).toBe(CLIENT_ID);

    const none = await service.getWrapsForCaller([MESSAGE_ID], OUTSIDER_ID);
    expect(none.size).toBe(0);
  });

  it('readWrapForCaller ném FORBIDDEN khi người gọi không có wrap', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();
    await service.saveWraps(MESSAGE_ID, [wrapPayload(CLIENT_ID)]);

    await expect(
      service.readWrapForCaller(MESSAGE_ID, OUTSIDER_ID, 'therapist'),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
  });

  it('supervisor escrow đọc wrap → ghi audit `chat_escrow_read`', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();
    await service.saveWraps(MESSAGE_ID, [wrapPayload(SUPERVISOR_ID)]);

    const wrap = await service.readWrapForCaller(MESSAGE_ID, SUPERVISOR_ID, 'supervisor');
    expect(wrap.recipientUserId).toBe(SUPERVISOR_ID);

    const logs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'chat_escrow_read'));
    const mine = logs.filter((l) => l.entityId === MESSAGE_ID);
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(mine[0]!.actorId).toBe(SUPERVISOR_ID);
    expect(mine[0]!.entity).toBe('chat_message');
    expect(mine[0]!.metadata).toContain(THREAD_ID);
  });

  it('thành viên thread đọc wrap → KHÔNG ghi audit escrow', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();
    await service.saveWraps(MESSAGE_ID, [wrapPayload(CLIENT_ID)]);

    await service.readWrapForCaller(MESSAGE_ID, CLIENT_ID, 'client');

    const logs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'chat_escrow_read'));
    expect(logs.filter((l) => l.entityId === MESSAGE_ID)).toHaveLength(0);
  });

  it('resolveRecipients gồm 2 thành viên + supervisor được phân công, KHÔNG gồm admin', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);
    await cleanup();
    await seed();

    const result = await service.resolveRecipients(THREAD_ID, CLIENT_ID);

    expect(result.expectedUserIds).toContain(CLIENT_ID);
    expect(result.expectedUserIds).toContain(COUNSELOR_ID);
    expect(result.expectedUserIds).toContain(SUPERVISOR_ID);
    expect(result.expectedUserIds).not.toContain(ADMIN_ID);
    expect(result.expectedUserIds).not.toContain(OUTSIDER_ID);
    expect(result.droppedSupervisorIds).toEqual([]);
  });

  it('isThreadMember nhận đúng 2 thành viên, KHÔNG tính admin/supervisor escrow', () => {
    const thread = {
      id: THREAD_ID,
      kind: 'care',
      clientId: CLIENT_ID,
      counselorId: COUNSELOR_ID,
      supervisorId: null,
    };
    expect(MessageKeyService.isThreadMember(thread, CLIENT_ID)).toBe(true);
    expect(MessageKeyService.isThreadMember(thread, COUNSELOR_ID)).toBe(true);
    // Supervisor escrow KHÔNG phải thành viên → đọc qua lớp escrow → có audit.
    expect(MessageKeyService.isThreadMember(thread, SUPERVISOR_ID)).toBe(false);
    expect(MessageKeyService.isThreadMember(thread, ADMIN_ID)).toBe(false);
  });

  it('findInvalidWrapTargets phát hiện wrap trỏ sai public key', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new MessageKeyService(db);

    // Không có row `user_e2e_keys` nào → mọi wrap đều "sai" (key không tồn tại).
    const invalid = await service.findInvalidWrapTargets([
      wrapPayload(CLIENT_ID),
      wrapPayload(COUNSELOR_ID),
    ]);
    expect(invalid).toHaveLength(2);

    const none = await service.findInvalidWrapTargets([]);
    expect(none).toEqual([]);
  });
});

describe('escrowDisclosureService — công bố giám sát', () => {
  let dbOk = false;
  const DISCLOSURE_USER_ID = 'u-wrap-disclosure';

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    const db = await getDb();
    const now = new Date().toISOString();
    await db
      .delete(users)
      .where(eq(users.id, DISCLOSURE_USER_ID))
      .catch(() => undefined);
    await db.insert(users).values({
      id: DISCLOSURE_USER_ID,
      email: 'wrap-disclosure@cbt.local',
      passwordHash: 'x',
      fullName: 'Wrap Disclosure',
      nickname: 'Test 6',
      uniqueCode: '@wrap-disclosure-6x',
      role: 'client',
      status: 'active',
      failedLoginAttempts: 0,
      createdAt: now,
      updatedAt: now,
    });
  });

  afterAll(async () => {
    const db = await getDb();
    await db.delete(users).where(eq(users.id, DISCLOSURE_USER_ID));
    await closeDatabase();
  });

  it('chưa chấp nhận → accepted = false', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new EscrowDisclosureService(db);
    await db
      .update(users)
      .set({ escrowDisclosureAcceptedAt: null })
      .where(eq(users.id, DISCLOSURE_USER_ID));

    const state = await service.getState(DISCLOSURE_USER_ID);
    expect(state.accepted).toBe(false);
    expect(state.acceptedAt).toBeNull();
  });

  it('accept ghi mốc thời gian; gọi lần 2 giữ nguyên mốc cũ (idempotent)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new EscrowDisclosureService(db);
    await db
      .update(users)
      .set({ escrowDisclosureAcceptedAt: null })
      .where(eq(users.id, DISCLOSURE_USER_ID));

    const first = await service.accept(DISCLOSURE_USER_ID);
    expect(first.accepted).toBe(true);
    expect(first.acceptedAt).toBeTruthy();

    const second = await service.accept(DISCLOSURE_USER_ID);
    expect(second.accepted).toBe(true);
    expect(second.acceptedAt).toBe(first.acceptedAt);

    const state = await service.getState(DISCLOSURE_USER_ID);
    expect(state.accepted).toBe(true);
  });
});
