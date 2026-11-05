import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { userE2eKeys } from '../../../database/drizzle/schema.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { env as appEnv } from '../../../config/env.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 phút
const CHALLENGE_HMAC_KEY = appEnv.JWT_ACCESS_SECRET; // reuse strong secret

/** Khoá đã được thiết lập ở nơi khác — user phải khôi phục bằng 12 từ. */
const DUPLICATE_KEY_MESSAGE =
  'Khoá đã được thiết lập trên thiết bị khác — hãy khôi phục bằng 12 từ';

/**
 * Service quản lý public key E2E của người dùng.
 *
 * Bảng lưu trữ: `user_e2e_keys` — **dùng chung cho cả client và bác sĩ**.
 * Trước đây chỉ có `counselor_keys` (chỉ therapist). Bảng mới có unique index
 * lọc theo `deleted_at IS NULL` ⇒ xoay khoá (soft-delete row cũ) vẫn hợp lệ.
 *
 * BE-side nhiệm vụ:
 * 1. Phát challenge (signed nonce) cho FE khi user bắt đầu setup/recover.
 * 2. Lưu public key + recovery hash khi setup/recover thành công.
 * 3. Lookup public key để FE mã hoá khi gửi message.
 * 4. Verify recovery hash khi user khôi phục trên device mới.
 *
 * LƯU Ý: BE KHÔNG BAO GIỜ giữ private key. Argon2id + BIP39 derivation
 * chạy 100% trong browser (FE module `cryptoClient.js`).
 *
 * ## Ghi chú migrate TypeORM → Drizzle
 *
 * - `findOne({ where: { userId } })` → `.top(1)` + `and(eq, isNull(deletedAt))`.
 * - `softDelete({ id })` → `UPDATE ... SET deleted_at = <now>` (không xoá hẳn,
 *   giữ audit trail).
 * - Cột `varbinary` trả `Buffer` từ driver `mssql` — không cần chuyển đổi.
 * - `key_creation` là `datetime2` mode string → so sánh/serialize bằng ISO.
 */
export class CryptoKeyService {
  private readonly audit: DrizzleAuditService;

  constructor(private readonly db: Db) {
    this.audit = new DrizzleAuditService(db);
  }

  // ─── Challenge ─────────────────────────────────────────────────────────

  /**
   * Sinh challenge ngẫu nhiên 32 bytes + HMAC-SHA256(secret) để FE verify.
   * FE dùng challenge làm salt cho Argon2id → chống precomputation.
   *
   * @returns challenge dạng hex (salt) + signature hex (HMAC).
   */
  async issueChallenge(userId: string): Promise<{ challenge: string; expiresAt: string }> {
    const challenge = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);

    // Stash challenge in audit log (best-effort, no PHI).
    await this.audit.record({
      actorId: userId,
      action: 'crypto_challenge_issued',
      entity: 'user_e2e_key',
      entityId: userId,
      metadata: { expiresAt: expiresAt.toISOString() },
    });

    return { challenge, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Verify HMAC signature của challenge (FE dùng để chắc chắn challenge từ BE).
   * FE flow: userId → GET /challenge → { challenge, signature } →
   *          verify signature trước khi dùng.
   */
  static verifyChallenge(challenge: string, signature: string): boolean {
    try {
      const expected = createHmac('sha256', CHALLENGE_HMAC_KEY).update(challenge).digest('hex');
      const sigBuf = Buffer.from(signature, 'hex');
      const expBuf = Buffer.from(expected, 'hex');
      if (sigBuf.length !== expBuf.length) return false;
      return timingSafeEqual(sigBuf, expBuf);
    } catch {
      return false;
    }
  }

  /** Helper: ký challenge (dùng nội bộ cho endpoint phát hành). */
  static signChallenge(challenge: string): string {
    return createHmac('sha256', CHALLENGE_HMAC_KEY).update(challenge).digest('hex');
  }

  // ─── Lookup ────────────────────────────────────────────────────────────

  /** Public key đang active của 1 user (cho FE mã hoá). */
  async getPublicKey(userId: string): Promise<{
    userId: string;
    keyId: string;
    publicKey: string; // base64
    signingPublicKey: string; // base64
    keyCreation: string;
  } | null> {
    const row = await this.findActiveKey(userId);
    if (!row) return null;
    return {
      userId: row.userId,
      keyId: row.id,
      publicKey: Buffer.from(row.publicKey).toString('base64'),
      signingPublicKey: Buffer.from(row.signingPublicKey).toString('base64'),
      // `key_creation` là datetime2 → driver trả chuỗi ISO. Bản TypeORM trả
      // `Date` và `.toISOString()` — client không nhận thấy khác biệt.
      keyCreation: new Date(row.keyCreation).toISOString(),
    };
  }

  /** FE check xem user đã setup E2E chưa. */
  async hasKey(userId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: userE2eKeys.id })
      .top(1)
      .from(userE2eKeys)
      .where(and(eq(userE2eKeys.userId, userId), isNull(userE2eKeys.deletedAt)));
    return rows.length > 0;
  }

  /**
   * Row key **đang active** của user (chưa soft-delete).
   *
   * Dùng cho `KeyStatusService` và các nơi cần cả thông tin khoá của bên kia.
   */
  async getActiveKeyByUser(userId: string): Promise<UserKeyRow | null> {
    const row = await this.findActiveKey(userId);
    if (!row) return null;
    return {
      keyId: row.id,
      userId: row.userId,
      publicKey: Buffer.from(row.publicKey).toString('base64'),
      signingPublicKey: Buffer.from(row.signingPublicKey).toString('base64'),
      keyCreation: new Date(row.keyCreation).toISOString(),
    };
  }

  /** Lấy khoá theo `keyId` (kể cả row đã soft-delete) — dùng cho tra cứu. */
  async getKeyById(keyId: string): Promise<UserKeyRow | null> {
    const rows = await this.db.select().top(1).from(userE2eKeys).where(eq(userE2eKeys.id, keyId));
    const row = rows[0];
    if (!row) return null;
    return {
      keyId: row.id,
      userId: row.userId,
      publicKey: Buffer.from(row.publicKey).toString('base64'),
      signingPublicKey: Buffer.from(row.signingPublicKey).toString('base64'),
      keyCreation: new Date(row.keyCreation).toISOString(),
    };
  }

  /**
   * Kiểm tra `keyId` có thuộc về `userId` hay không.
   *
   * Ném `FORBIDDEN` nếu không — dùng để chặn IDOR (user A đọc khoá của
   * user B bằng cách đoán `keyId`).
   */
  async assertKeyOwner(keyId: string, userId: string): Promise<UserKeyRow> {
    const key = await this.getKeyById(keyId);
    if (!key) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy khoá');
    }
    if (key.userId !== userId) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'Khoá không thuộc về người dùng này');
    }
    return key;
  }

  // ─── Setup ─────────────────────────────────────────────────────────────

  /**
   * Setup key mới (first login) HOẠC rotate (mất device).
   *
   * @param input.publicKey X25519 public key 32 bytes
   * @param input.signingPublicKey Ed25519 public key 32 bytes
   * @param input.recoveryHash SHA256(BIP39 mnemonic) 32 bytes
   * @param input.isRotation true nếu rotate (sẽ soft-delete row cũ)
   */
  async setupKey(input: {
    userId: string;
    publicKey: Buffer;
    signingPublicKey: Buffer;
    recoveryHash: Buffer;
    isRotation?: boolean;
  }): Promise<{ keyId: string }> {
    if (input.publicKey.length !== 32) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'publicKey phải đúng 32 bytes');
    }
    if (input.signingPublicKey.length !== 32) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'signingPublicKey phải đúng 32 bytes');
    }
    if (input.recoveryHash.length !== 32) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'recoveryHash phải đúng 32 bytes');
    }

    if (input.isRotation) {
      // Soft-delete row cũ (giữ audit trail). Unique index lọc theo
      // `deleted_at IS NULL` ⇒ row cũ không còn chặn insert row mới.
      const existing = await this.findActiveKey(input.userId);
      if (existing) {
        await this.softDeleteKey(existing.id, 'manual_rotate');
      }
    }

    const id = `uek-${Date.now()}-${randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    try {
      await this.db.insert(userE2eKeys).values({
        id,
        userId: input.userId,
        publicKey: input.publicKey,
        signingPublicKey: input.signingPublicKey,
        keyCreation: now,
        recoveryHash: input.recoveryHash,
        rotatedAt: null,
        rotationReason: null,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      // Unique index `UX_user_e2e_keys_user_active` bị vi phạm ⇒ user đã có
      // khoá active (thường là setup trên thiết bị khác) → yêu cầu khôi phục.
      if (isUniqueViolation(error)) {
        throw new AppError(ERROR_CODES.CONFLICT, DUPLICATE_KEY_MESSAGE, { cause: error });
      }
      throw error;
    }

    await this.audit.record({
      actorId: input.userId,
      action: input.isRotation ? 'crypto_key_rotated' : 'crypto_setup',
      entity: 'user_e2e_key',
      entityId: id,
      metadata: { keyId: id, publicKeyFingerprint: fingerprint(input.publicKey) },
    });

    return { keyId: id };
  }

  // ─── Recovery ──────────────────────────────────────────────────────────

  /**
   * Verify recovery: user nhập 12 từ → FE derive lại keypair →
   * gửi pubKey + recoveryHash → BE so sánh recoveryHash với stored hash.
   * Match → audit `crypto_recovery`, return keyId.
   */
  async verifyRecovery(input: {
    userId: string;
    publicKey: Buffer;
    recoveryHash: Buffer;
  }): Promise<{ keyId: string }> {
    const row = await this.findActiveKey(input.userId);
    if (!row) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Người dùng chưa setup E2E key');
    }
    const stored = Buffer.from(row.recoveryHash);
    if (
      stored.length !== input.recoveryHash.length ||
      !timingSafeEqual(stored, input.recoveryHash)
    ) {
      // Audit failed attempt — quan trọng cho an ninh (phát hiện brute-force mnemonic).
      await this.audit.record({
        actorId: input.userId,
        action: 'crypto_recovery_failed',
        entity: 'user_e2e_key',
        entityId: row.id,
        metadata: { reason: 'recovery_hash_mismatch' },
      });
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS, 'Mnemonic không khớp với dữ liệu đã lưu');
    }

    await this.audit.record({
      actorId: input.userId,
      action: 'crypto_recovery',
      entity: 'user_e2e_key',
      entityId: row.id,
      metadata: { keyId: row.id, publicKeyFingerprint: fingerprint(input.publicKey) },
    });

    return { keyId: row.id };
  }

  // ─── Admin reset ───────────────────────────────────────────────────────

  /**
   * Admin reset (quên cả passphrase lẫn mnemonic) — soft-delete row cũ,
   * để user setup lại trên thiết bị.
   *
   * History chat cũ giữ ciphertext (không ai đọc được), audit
   * `crypto_admin_reset` để đánh dấu.
   */
  async adminReset(userId: string, supervisorId: string): Promise<void> {
    const existing = await this.findActiveKey(userId);
    if (existing) {
      await this.softDeleteKey(existing.id, 'admin_reset');
    }

    await this.audit.record({
      actorId: supervisorId,
      action: 'crypto_admin_reset',
      entity: 'user_e2e_key',
      entityId: existing?.id ?? 'none',
      metadata: { targetUserId: userId, reason: 'forgot_passphrase_and_mnemonic' },
    });
  }

  /** Row key đang active của user (chưa soft-delete). */
  private async findActiveKey(
    userId: string,
  ): Promise<typeof userE2eKeys.$inferSelect | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(userE2eKeys)
      .where(and(eq(userE2eKeys.userId, userId), isNull(userE2eKeys.deletedAt)));
    return rows[0];
  }

  /**
   * Soft-delete 1 key + ghi `rotated_at` / `rotation_reason`.
   *
   * TypeORM làm 2 lệnh: `save()` set `rotatedAt`/`rotationReason`, rồi
   * `softDelete()` set `deleted_at`. Gộp làm 1 `UPDATE` — cùng kết quả.
   */
  private async softDeleteKey(id: string, reason: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .update(userE2eKeys)
      .set({ rotatedAt: now, rotationReason: reason, deletedAt: now, updatedAt: now })
      .where(eq(userE2eKeys.id, id));
  }
}

/** Khoá E2E đã chuẩn hoá — key material ở dạng base64. */
export interface UserKeyRow {
  keyId: string;
  userId: string;
  publicKey: string;
  signingPublicKey: string;
  keyCreation: string;
}

/**
 * Kiểm tra lỗi insert là vi phạm unique index.
 *
 * Driver `mssql` trả `RequestError` với `code`/`number`; Drizzle bọc trong
 * `DrizzleQueryError` với `cause` gốc. Kiểm tra cả hai tầng để không phụ
 * thuộc vào cách bọc lỗi của từng phiên bản driver.
 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const outer = error as { code?: unknown; number?: unknown; cause?: unknown };
  if (outer.code === 'EREQUEST' && outer.number === 2601) return true;
  if (outer.code === 'SQLITE_CONSTRAINT') return true;
  return isUniqueViolation(outer.cause);
}

/**
 * Fingerprint 16 hex chars (8 bytes) của public key (chỉ để log audit, không dùng làm ID).
 * SHA256 → lấy 8 bytes đầu → hex. Không đảo ngược được.
 */
function fingerprint(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 16);
}
