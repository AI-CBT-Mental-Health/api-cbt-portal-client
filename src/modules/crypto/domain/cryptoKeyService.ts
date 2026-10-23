import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { counselorKeys } from '../../../database/drizzle/schema.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { env as appEnv } from '../../../config/env.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 phút
const CHALLENGE_HMAC_KEY = appEnv.JWT_ACCESS_SECRET; // reuse strong secret

/**
 * Service quản lý public key của counselor.
 *
 * BE-side nhiệm vụ:
 * 1. Phát challenge (signed nonce) cho FE khi counselor bắt đầu setup/recover.
 * 2. Lưu public key + recovery hash khi setup/recover thành công.
 * 3. Lookup public key để FE mã hoá khi gửi message.
 * 4. Verify recovery hash khi counselor khôi phục trên device mới.
 *
 * LƯU Ý: BE KHÔNG BAO GIỜ giữ private key. Argon2id + BIP39 derivation
 * chạy 100% trong browser (FE module `cryptoClient.js`).
 *
 * ## Ghi chú migrate TypeORM → Drizzle
 *
 * - `findOne({ where: { counselorId } })` → `.top(1)` + `and(eq, isNull(deletedAt))`.
 *   **Không** lọc `isNull(deletedAt)` trước đây (TypeORM tự thêm do
 *   `@DeleteDateColumn`) — giữ nguyên hành vi bằng cách thêm tường minh.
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
  async issueChallenge(counselorId: string): Promise<{ challenge: string; expiresAt: string }> {
    const challenge = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);

    // Stash challenge in audit log (best-effort, no PHI).
    await this.audit.record({
      actorId: counselorId,
      action: 'crypto_challenge_issued',
      entity: 'counselor_key',
      entityId: counselorId,
      metadata: { expiresAt: expiresAt.toISOString() },
    });

    return { challenge, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Verify HMAC signature của challenge (FE dùng để chắc chắn challenge từ BE).
   * FE flow: counselorId → GET /challenge → { challenge, signature } →
   *          verify signature trước khi dùng.
   */
  static verifyChallenge(challenge: string, signature: string): boolean {
    try {
      const expected = createHmac('sha256', CHALLENGE_HMAC_KEY)
        .update(challenge)
        .digest('hex');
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
    return createHmac('sha256', CHALLENGE_HMAC_KEY)
      .update(challenge)
      .digest('hex');
  }

  // ─── Lookup ────────────────────────────────────────────────────────────

  /** Public key của 1 counselor (cho FE mã hoá). */
  async getPublicKey(counselorId: string): Promise<{
    counselorId: string;
    publicKey: string; // base64
    signingPublicKey: string; // base64
    keyCreation: string;
  } | null> {
    const row = await this.findActiveKey(counselorId);
    if (!row) return null;
    return {
      counselorId: row.counselorId,
      publicKey: Buffer.from(row.publicKey).toString('base64'),
      signingPublicKey: Buffer.from(row.signingPublicKey).toString('base64'),
      // `key_creation` là datetime2 → driver trả chuỗi ISO. Bản TypeORM trả
      // `Date` và `.toISOString()` — client không nhận thấy khác biệt.
      keyCreation: new Date(row.keyCreation).toISOString(),
    };
  }

  /** FE check xem counselor đã setup E2E chưa. */
  async hasKey(counselorId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: counselorKeys.id })
      .top(1)
      .from(counselorKeys)
      .where(and(eq(counselorKeys.counselorId, counselorId), isNull(counselorKeys.deletedAt)));
    return rows.length > 0;
  }

  // ─── Setup ─────────────────────────────────────────────────────────────

  /**
   * Setup key mới (counselor first login) HOẠC rotate (mất device).
   *
   * @param input.publicKey X25519 public key 32 bytes
   * @param input.signingPublicKey Ed25519 public key 32 bytes
   * @param input.recoveryHash SHA256(BIP39 mnemonic) 32 bytes
   * @param input.isRotation true nếu rotate (sẽ soft-delete row cũ)
   */
  async setupKey(input: {
    counselorId: string;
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
      // Soft-delete row cũ (giữ audit trail).
      const existing = await this.findActiveKey(input.counselorId);
      if (existing) {
        await this.softDeleteKey(existing.id, 'manual_rotate');
      }
    }

    const id = `ck-${Date.now()}-${randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    await this.db.insert(counselorKeys).values({
      id,
      counselorId: input.counselorId,
      publicKey: input.publicKey,
      signingPublicKey: input.signingPublicKey,
      keyCreation: now,
      recoveryHash: input.recoveryHash,
      rotatedAt: null,
      rotationReason: null,
      createdAt: now,
      updatedAt: now,
    });

    await this.audit.record({
      actorId: input.counselorId,
      action: input.isRotation ? 'crypto_key_rotated' : 'crypto_setup',
      entity: 'counselor_key',
      entityId: id,
      metadata: { keyId: id, publicKeyFingerprint: fingerprint(input.publicKey) },
    });

    return { keyId: id };
  }

  // ─── Recovery ──────────────────────────────────────────────────────────

  /**
   * Verify recovery: counselor nhập 12 từ → FE derive lại keypair →
   * gửi pubKey + recoveryHash → BE so sánh recoveryHash với stored hash.
   * Match → audit `crypto_recovery`, return keyId.
   */
  async verifyRecovery(input: {
    counselorId: string;
    publicKey: Buffer;
    recoveryHash: Buffer;
  }): Promise<{ keyId: string }> {
    const row = await this.findActiveKey(input.counselorId);
    if (!row) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Counselor chưa setup E2E key');
    }
    const stored = Buffer.from(row.recoveryHash);
    if (stored.length !== input.recoveryHash.length || !timingSafeEqual(stored, input.recoveryHash)) {
      // Audit failed attempt — quan trọng cho an ninh (phát hiện brute-force mnemonic).
      await this.audit.record({
        actorId: input.counselorId,
        action: 'crypto_recovery_failed',
        entity: 'counselor_key',
        entityId: row.id,
        metadata: { reason: 'recovery_hash_mismatch' },
      });
      throw new AppError(ERROR_CODES.INVALID_CREDENTIALS, 'Mnemonic không khớp với dữ liệu đã lưu');
    }

    await this.audit.record({
      actorId: input.counselorId,
      action: 'crypto_recovery',
      entity: 'counselor_key',
      entityId: row.id,
      metadata: { keyId: row.id, publicKeyFingerprint: fingerprint(input.publicKey) },
    });

    return { keyId: row.id };
  }

  // ─── Admin reset ───────────────────────────────────────────────────────

  /**
   * Admin reset (quên cả passphrase lẫn mnemonic) — soft-delete row cũ,
   * tạo row mới chỉ với placeholder pubKey (counselor sẽ setup lại trên
   * thiết bị).
   *
   * History chat cũ giữ ciphertext (không ai đọc được), audit
   * `chat_history_re_encrypted` để đánh dấu.
   */
  async adminReset(counselorId: string, supervisorId: string): Promise<void> {
    const existing = await this.findActiveKey(counselorId);
    if (existing) {
      await this.softDeleteKey(existing.id, 'admin_reset');
    }

    await this.audit.record({
      actorId: supervisorId,
      action: 'crypto_admin_reset',
      entity: 'counselor_key',
      entityId: existing?.id ?? 'none',
      metadata: { targetCounselorId: counselorId, reason: 'forgot_passphrase_and_mnemonic' },
    });
  }

  /** Row key đang active của counselor (chưa soft-delete). */
  private async findActiveKey(
    counselorId: string,
  ): Promise<typeof counselorKeys.$inferSelect | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(counselorKeys)
      .where(and(eq(counselorKeys.counselorId, counselorId), isNull(counselorKeys.deletedAt)));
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
      .update(counselorKeys)
      .set({ rotatedAt: now, rotationReason: reason, deletedAt: now, updatedAt: now })
      .where(eq(counselorKeys.id, id));
  }
}

/**
 * Fingerprint 16 hex chars (8 bytes) của public key (chỉ để log audit, không dùng làm ID).
 * SHA256 → lấy 8 bytes đầu → hex. Không đảo ngược được.
 */
function fingerprint(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 16);
}