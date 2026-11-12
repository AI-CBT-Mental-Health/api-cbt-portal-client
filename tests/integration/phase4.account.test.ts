/**
 * Integration test cho `DeletionService` (module `account`, Pha 4).
 *
 * Đây là flow **xoá tài khoản theo quyền** (ND 13/2023 Điều 11) — test tập
 * trung vào 4 mốc dễ sai khi migrate:
 *
 * 1. **Cooling-off 7 ngày**: `confirmDeletion` set
 *    `scheduled_deletion_at = now + 7d` — không phải xoá ngay.
 * 2. **Idempotent**: gọi `requestDeletion` 2 lần phải trả **cùng**
 *    `requestId`/`confirmToken` (user bấm nút nhiều lần).
 * 3. **Anonymize PII**: sau `completeDeletion`, email/fullName/phone/avatar bị
 *    ghi đè, `status = 'inactive'`, `deleted_at` được set — nhưng `id` và
 *    `role` **giữ nguyên** (audit log y tế cần truy vết).
 * 4. **Revoke token**: mọi refresh token còn hiệu lực phải bị thu hồi.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import {
  deletionRequests,
  notificationPreferences,
  refreshTokens,
  users,
} from '../../src/database/drizzle/schema.js';
import { DeletionService } from '../../src/modules/account/domain/deletionService.js';

describe('Pha 4 — account/deletion (Drizzle)', () => {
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

  const USER_ID = 'u-del-test-user';

  async function cleanup() {
    const db = await getDb();
    await db.delete(deletionRequests).where(eq(deletionRequests.userId, USER_ID));
    await db.delete(notificationPreferences).where(eq(notificationPreferences.userId, USER_ID));
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, USER_ID));
    await db.delete(users).where(eq(users.id, USER_ID));
  }

  async function seedUser() {
    const db = await getDb();
    const now = new Date().toISOString();
    await db.delete(users).where(eq(users.id, USER_ID));
    await db.insert(users).values({
      id: USER_ID,
      email: 'del-test@cbt.local',
      passwordHash: 'x',
      fullName: 'Nguyen Van Xoa',
      nickname: 'Test 1',
      uniqueCode: '@nguyen-van-xoa-1x',
      phone: '0900000000',
      avatar: 'https://cdn.test/avatar.png',
      role: 'client',
      status: 'active',
      failedLoginAttempts: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  it('requestDeletion: tạo request pending + confirmToken', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);

      const result = await service.requestDeletion(USER_ID, 'Khong dung nua', {});
      expect(result.requestId).toMatch(/^dr-/);
      expect(result.confirmToken).toHaveLength(64);

      const rows = await db
        .select()
        .from(deletionRequests)
        .where(eq(deletionRequests.userId, USER_ID));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.status).toBe('pending');
      expect(rows[0]!.reason).toBe('Khong dung nua');
    } finally {
      await cleanup();
    }
  });

  it('requestDeletion: gọi 2 lần trả cùng request (idempotent)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);

      const first = await service.requestDeletion(USER_ID, null, {});
      const second = await service.requestDeletion(USER_ID, null, {});
      expect(second.requestId).toBe(first.requestId);
      expect(second.confirmToken).toBe(first.confirmToken);

      const rows = await db
        .select()
        .from(deletionRequests)
        .where(eq(deletionRequests.userId, USER_ID));
      expect(rows).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('confirmDeletion: set confirmed + scheduled = now + 7 ngày', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);

      const { confirmToken } = await service.requestDeletion(USER_ID, null, {});
      const before = Date.now();
      const result = await service.confirmDeletion(confirmToken, {});

      expect(result.userId).toBe(USER_ID);
      // Cooling-off ~7 ngày (±1 phút cho độ trễ test).
      const diffDays = (result.scheduledDeletionAt.getTime() - before) / (24 * 60 * 60 * 1000);
      expect(diffDays).toBeGreaterThan(6.9);
      expect(diffDays).toBeLessThan(7.1);

      const rows = await db
        .select()
        .from(deletionRequests)
        .where(eq(deletionRequests.userId, USER_ID));
      expect(rows[0]!.status).toBe('confirmed');
      expect(rows[0]!.confirmedAt).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('confirmDeletion: token sai → ném lỗi', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);

      await expect(service.confirmDeletion('a'.repeat(64), {})).rejects.toThrow(
        /Confirm token is invalid/,
      );
    } finally {
      await cleanup();
    }
  });

  it('cancelDeletion: chuyển request sang cancelled', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);

      await service.requestDeletion(USER_ID, null, {});
      await service.cancelDeletion(USER_ID, {});

      const rows = await db
        .select()
        .from(deletionRequests)
        .where(eq(deletionRequests.userId, USER_ID));
      expect(rows[0]!.status).toBe('cancelled');
      expect(rows[0]!.cancelledAt).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('getStatus: none khi chưa có request, pending khi vừa tạo', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);

      const none = await service.getStatus(USER_ID);
      expect(none.status).toBe('none');
      expect(none.hasPending).toBe(false);

      await service.requestDeletion(USER_ID, null, {});
      const pending = await service.getStatus(USER_ID);
      expect(pending.status).toBe('pending');
      expect(pending.hasPending).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('completeDeletion: anonymize PII + revoke token + đánh dấu completed', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);

      // Seed refresh token còn hiệu lực + notification preference.
      const now = new Date().toISOString();
      await db.insert(refreshTokens).values({
        id: 'rt-del-test-1',
        userId: USER_ID,
        tokenHash: 'hash-del-test-1',
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        revokedAt: null,
        userAgent: 'vitest',
        ipAddress: '127.0.0.1',
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(notificationPreferences).values({
        id: 'np-del-test-1',
        userId: USER_ID,
        webPushSubscription: '{"endpoint":"https://push.test/x"}',
        webPushEnabled: true,
        locale: 'vi',
        createdAt: now,
        updatedAt: now,
      });

      const { confirmToken } = await service.requestDeletion(USER_ID, null, {});
      await service.confirmDeletion(confirmToken, {});
      await service.completeDeletion(USER_ID, {});

      const userRows = await db.select().from(users).where(eq(users.id, USER_ID));
      const user = userRows[0]!;
      // PII đã bị anonymize.
      expect(user.email).toMatch(/^deleted-[0-9a-f]{12}@removed\.local$/);
      expect(user.fullName).toBe('Người dùng đã xoá');
      expect(user.phone).toBeNull();
      expect(user.avatar).toBeNull();
      expect(user.status).toBe('inactive');
      expect(user.deletedAt).not.toBeNull();
      // `id` + `role` giữ nguyên (audit log y tế cần truy vết).
      expect(user.id).toBe(USER_ID);
      expect(user.role).toBe('client');

      // Refresh token đã bị thu hồi.
      const tokens = await db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, USER_ID));
      expect(tokens[0]!.revokedAt).not.toBeNull();

      // Web-push đã bị purge.
      const prefs = await db
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, USER_ID));
      expect(prefs[0]!.webPushSubscription).toBeNull();
      expect(prefs[0]!.webPushEnabled).toBe(false);

      // Request đánh dấu completed.
      const reqs = await db
        .select()
        .from(deletionRequests)
        .where(eq(deletionRequests.userId, USER_ID));
      expect(reqs[0]!.status).toBe('completed');
      expect(reqs[0]!.completedAt).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('findDueForCompletion: chỉ trả request confirmed đã đến hạn', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser();
      const service = new DeletionService(db);
      const now = new Date().toISOString();

      await db.insert(deletionRequests).values([
        {
          id: 'dr-test-due',
          userId: USER_ID,
          status: 'confirmed',
          confirmToken: 'tok-due',
          scheduledDeletionAt: new Date(Date.now() - 86400000).toISOString(),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'dr-test-not-due',
          userId: USER_ID,
          status: 'confirmed',
          confirmToken: 'tok-not-due',
          scheduledDeletionAt: new Date(Date.now() + 86400000).toISOString(),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'dr-test-pending',
          userId: USER_ID,
          status: 'pending',
          confirmToken: 'tok-pending',
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const due = await service.findDueForCompletion(new Date());
      const ids = due.map((r) => r.id);
      expect(ids).toContain('dr-test-due');
      expect(ids).not.toContain('dr-test-not-due');
      expect(ids).not.toContain('dr-test-pending');
    } finally {
      await cleanup();
    }
  });
});