/**
 * Integration test — `user_e2e_keys` (khoá E2E dùng chung cho client và
 * bác sĩ).
 *
 * Phạm vi:
 * 1. `setupKey` tạo row active cho **client** (trước đây chỉ therapist).
 * 2. `getPublicKey` trả `keyId` + key material base64.
 * 3. `getActiveKeyByUser` / `getKeyById` / `hasKey` hoạt động đúng.
 * 4. `assertKeyOwner` chặn IDOR.
 * 5. Setup lần hai (không rotate) → `CONFLICT` với message "khôi phục bằng 12 từ".
 *
 * Cần MSSQL container + migration `20261105150000_user_e2e_keys` đã chạy.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { userE2eKeys, users } from '../../src/database/drizzle/schema.js';
import { CryptoKeyService } from '../../src/modules/crypto/domain/cryptoKeyService.js';
import { ERROR_CODES } from '../../src/core/errors/AppError.js';

const CLIENT_ID = 'u-crypto-keys-client';
const THERAPIST_ID = 'u-crypto-keys-therapist';

const PUBKEY = Buffer.alloc(32, 7);
const SIGN_PUBKEY = Buffer.alloc(32, 9);
const RECOVERY = Buffer.alloc(32, 11);

describe('crypto.keys — user_e2e_keys', () => {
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
        email: 'crypto-keys-client@cbt.local',
        passwordHash: 'x',
        fullName: 'Crypto Keys Client',
        nickname: 'Test 1',
        uniqueCode: '@crypto-keys-clie-1x',
        role: 'client',
        status: 'active',
        failedLoginAttempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: THERAPIST_ID,
        email: 'crypto-keys-therapist@cbt.local',
        passwordHash: 'x',
        fullName: 'Crypto Keys Therapist',
        nickname: 'Test 2',
        uniqueCode: '@crypto-keys-ther-2x',
        role: 'therapist',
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
    await db.delete(userE2eKeys).where(eq(userE2eKeys.userId, THERAPIST_ID));
    await db.delete(users).where(eq(users.id, CLIENT_ID));
    await db.delete(users).where(eq(users.id, THERAPIST_ID));
  }

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  it('client cũng setup được E2E key (bảng dùng chung client + therapist)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      const result = await service.setupKey({
        userId: CLIENT_ID,
        publicKey: PUBKEY,
        signingPublicKey: SIGN_PUBKEY,
        recoveryHash: RECOVERY,
      });

      expect(result.keyId).toMatch(/^uek-/);

      const rows = await db.select().from(userE2eKeys).where(eq(userE2eKeys.userId, CLIENT_ID));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.deletedAt).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('getPublicKey trả keyId + key material base64', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      const { keyId } = await service.setupKey({
        userId: THERAPIST_ID,
        publicKey: PUBKEY,
        signingPublicKey: SIGN_PUBKEY,
        recoveryHash: RECOVERY,
      });

      const key = await service.getPublicKey(THERAPIST_ID);
      expect(key).not.toBeNull();
      expect(key!.keyId).toBe(keyId);
      expect(key!.userId).toBe(THERAPIST_ID);
      expect(key!.publicKey).toBe(PUBKEY.toString('base64'));
      expect(key!.signingPublicKey).toBe(SIGN_PUBKEY.toString('base64'));
      expect(key!.keyCreation).toBeTruthy();
    } finally {
      await cleanup();
    }
  });

  it('getPublicKey / hasKey / getActiveKeyByUser trả null khi user chưa setup', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      expect(await service.getPublicKey(CLIENT_ID)).toBeNull();
      expect(await service.hasKey(CLIENT_ID)).toBe(false);
      expect(await service.getActiveKeyByUser(CLIENT_ID)).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('getKeyById tìm được khoá theo id; assertKeyOwner chặn user khác', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      const { keyId } = await service.setupKey({
        userId: CLIENT_ID,
        publicKey: PUBKEY,
        signingPublicKey: SIGN_PUBKEY,
        recoveryHash: RECOVERY,
      });

      const byId = await service.getKeyById(keyId);
      expect(byId?.keyId).toBe(keyId);
      expect(byId?.userId).toBe(CLIENT_ID);

      const owned = await service.assertKeyOwner(keyId, CLIENT_ID);
      expect(owned.keyId).toBe(keyId);

      await expect(service.assertKeyOwner(keyId, THERAPIST_ID)).rejects.toMatchObject({
        code: ERROR_CODES.FORBIDDEN,
      });
      await expect(service.assertKeyOwner('uek-khong-ton-tai', CLIENT_ID)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
    } finally {
      await cleanup();
    }
  });

  it('setup lần hai cho cùng user (không rotate) → CONFLICT + gợi ý khôi phục 12 từ', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      await service.setupKey({
        userId: CLIENT_ID,
        publicKey: PUBKEY,
        signingPublicKey: SIGN_PUBKEY,
        recoveryHash: RECOVERY,
      });

      await expect(
        service.setupKey({
          userId: CLIENT_ID,
          publicKey: Buffer.alloc(32, 1),
          signingPublicKey: Buffer.alloc(32, 2),
          recoveryHash: Buffer.alloc(32, 3),
        }),
      ).rejects.toMatchObject({
        code: ERROR_CODES.CONFLICT,
        message: expect.stringContaining('12 từ'),
      });
    } finally {
      await cleanup();
    }
  });

  it('verifyRecovery khớp mnemonic → trả keyId; sai → INVALID_CREDENTIALS', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    await seedUsers();
    try {
      const service = new CryptoKeyService(db);
      const { keyId } = await service.setupKey({
        userId: CLIENT_ID,
        publicKey: PUBKEY,
        signingPublicKey: SIGN_PUBKEY,
        recoveryHash: RECOVERY,
      });

      const ok = await service.verifyRecovery({
        userId: CLIENT_ID,
        publicKey: PUBKEY,
        recoveryHash: RECOVERY,
      });
      expect(ok.keyId).toBe(keyId);

      await expect(
        service.verifyRecovery({
          userId: CLIENT_ID,
          publicKey: PUBKEY,
          recoveryHash: Buffer.alloc(32, 42),
        }),
      ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_CREDENTIALS });
    } finally {
      await cleanup();
    }
  });
});
