/**
 * Integration test — xoay khoá E2E (`crypto.rotation`).
 *
 * ## Vì sao test này quan trọng
 *
 * Unique index `UX_user_e2e_keys_user_active` lọc theo
 * `WHERE ([deleted_at] IS NULL)`. Nếu index KHÔNG lọc, xoay khoá sẽ vi phạm
 * unique constraint (row cũ đã soft-delete vẫn nằm trong index) → không
 * rotate được khoá mà không mất dữ liệu.
 *
 * Test bảo đảm:
 * 1. Xoay khoá thành công — row cũ được soft-delete, row mới là active.
 * 2. Mỗi user chỉ có **một** row active sau nhiều lần xoay.
 * 3. Row cũ vẫn còn trong DB (audit trail) với `deleted_at` + `rotation_reason`.
 * 4. Xoay khoá của user A không ảnh hưởng user B.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { userE2eKeys, users } from '../../src/database/drizzle/schema.js';
import { CryptoKeyService } from '../../src/modules/crypto/domain/cryptoKeyService.js';

const CLIENT_ID = 'u-crypto-rot-client';
const OTHER_ID = 'u-crypto-rot-other';

describe('crypto.rotation — xoay khoá không vi phạm unique index', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    await seedUsers();
  });

  afterAll(async () => {
    await cleanup();
    await closeDatabase();
  });

  async function seedUsers(): Promise<void> {
    const db = await getDb();
    const now = new Date().toISOString();
    await cleanup();
    await db.insert(users).values([
      {
        id: CLIENT_ID,
        email: 'crypto-rot-client@cbt.local',
        passwordHash: 'x',
        fullName: 'Crypto Rotation Client',
        nickname: 'Test 1',
        uniqueCode: '@crypto-rotation--1x',
        role: 'client',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: OTHER_ID,
        email: 'crypto-rot-other@cbt.local',
        passwordHash: 'x',
        fullName: 'Crypto Rotation Other',
        nickname: 'Test 2',
        uniqueCode: '@crypto-rotation--2x',
        role: 'client',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  async function cleanup(): Promise<void> {
    const db = await getDb();
    await db.delete(userE2eKeys).where(eq(userE2eKeys.userId, CLIENT_ID));
    await db.delete(userE2eKeys).where(eq(userE2eKeys.userId, OTHER_ID));
    await db.delete(users).where(eq(users.id, CLIENT_ID));
    await db.delete(users).where(eq(users.id, OTHER_ID));
  }

  async function activeRows(userId: string) {
    const db = await getDb();
    return db
      .select()
      .from(userE2eKeys)
      .where(and(eq(userE2eKeys.userId, userId), isNull(userE2eKeys.deletedAt)));
  }

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  it('xoay khoá: row cũ soft-delete, row mới active, mỗi user chỉ 1 key active', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);

      const first = await service.setupKey({
        userId: CLIENT_ID,
        publicKey: Buffer.alloc(32, 1),
        signingPublicKey: Buffer.alloc(32, 2),
        recoveryHash: Buffer.alloc(32, 3),
      });

      const second = await service.setupKey({
        userId: CLIENT_ID,
        publicKey: Buffer.alloc(32, 4),
        signingPublicKey: Buffer.alloc(32, 5),
        recoveryHash: Buffer.alloc(32, 6),
        isRotation: true,
      });

      expect(second.keyId).not.toBe(first.keyId);

      const active = await activeRows(CLIENT_ID);
      expect(active).toHaveLength(1);
      expect(active[0]!.id).toBe(second.keyId);

      // Row cũ vẫn còn (audit trail) + đã soft-delete.
      const all = await db.select().from(userE2eKeys).where(eq(userE2eKeys.userId, CLIENT_ID));
      expect(all).toHaveLength(2);
      const old = all.find((r) => r.id === first.keyId)!;
      expect(old.deletedAt).not.toBeNull();
      expect(old.rotatedAt).not.toBeNull();
      expect(old.rotationReason).toBe('manual_rotate');

      // `getPublicKey` trả về khoá MỚI.
      const current = await service.getPublicKey(CLIENT_ID);
      expect(current!.keyId).toBe(second.keyId);
      expect(current!.publicKey).toBe(Buffer.alloc(32, 4).toString('base64'));
    } finally {
      await cleanup();
    }
  });

  it('xoay khoá nhiều lần liên tiếp — vẫn chỉ 1 key active', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      for (let i = 0; i < 3; i += 1) {
        await service.setupKey({
          userId: CLIENT_ID,
          publicKey: Buffer.alloc(32, i + 1),
          signingPublicKey: Buffer.alloc(32, i + 11),
          recoveryHash: Buffer.alloc(32, i + 21),
          isRotation: i > 0,
        });
      }

      const active = await activeRows(CLIENT_ID);
      expect(active).toHaveLength(1);

      const all = await db.select().from(userE2eKeys).where(eq(userE2eKeys.userId, CLIENT_ID));
      expect(all).toHaveLength(3);
    } finally {
      await cleanup();
    }
  });

  it('xoay khoá user A không ảnh hưởng key active của user B', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      await service.setupKey({
        userId: OTHER_ID,
        publicKey: Buffer.alloc(32, 30),
        signingPublicKey: Buffer.alloc(32, 31),
        recoveryHash: Buffer.alloc(32, 32),
      });
      const before = await service.getPublicKey(OTHER_ID);

      await service.setupKey({
        userId: CLIENT_ID,
        publicKey: Buffer.alloc(32, 40),
        signingPublicKey: Buffer.alloc(32, 41),
        recoveryHash: Buffer.alloc(32, 42),
      });

      const after = await service.getPublicKey(OTHER_ID);
      expect(after!.keyId).toBe(before!.keyId);
      expect(await activeRows(OTHER_ID)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('adminReset soft-delete key active — user setup lại được', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      await service.setupKey({
        userId: CLIENT_ID,
        publicKey: Buffer.alloc(32, 50),
        signingPublicKey: Buffer.alloc(32, 51),
        recoveryHash: Buffer.alloc(32, 52),
      });

      await service.adminReset(CLIENT_ID, 'u-supervisor-1');
      expect(await activeRows(CLIENT_ID)).toHaveLength(0);

      // Setup lại được vì unique index chỉ tính row active.
      const again = await service.setupKey({
        userId: CLIENT_ID,
        publicKey: Buffer.alloc(32, 60),
        signingPublicKey: Buffer.alloc(32, 61),
        recoveryHash: Buffer.alloc(32, 62),
      });
      expect(again.keyId).toMatch(/^uek-/);
      expect(await activeRows(CLIENT_ID)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
