import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { env as appEnv } from '../../../config/env.js';
import { CryptoKeyService } from '../domain/cryptoKeyService.js';

const THERAPIST_ONLY = roleGuard('therapist');
const SUPERVISOR_OR_ADMIN = roleGuard('supervisor', 'admin');

const challengeResponseSchema = z.object({
  challenge: z.string().length(64), // 32 bytes hex
  signature: z.string().length(64), // HMAC-SHA256 hex
  expiresAt: z.string().datetime(),
});

const setupSchema = z.object({
  publicKey: z.string().length(44), // base64 32 bytes
  signingPublicKey: z.string().length(44),
  recoveryHash: z.string().length(44),
  isRotation: z.boolean().optional().default(false),
});

const recoverSchema = z.object({
  publicKey: z.string().length(44),
  recoveryHash: z.string().length(44),
});

const adminResetSchema = z.object({
  counselorId: z.string().min(1).max(64),
});

const counselorIdParam = z.object({
  id: z.string().min(1).max(64),
});

/**
 * Crypto REST routes — Phase 8 E2E.
 *
 * ADR-002 §8.3:
 * - GET  /api/v1/crypto/setup/challenge       — counselor first login
 * - POST /api/v1/crypto/setup                — save pubKey + recoveryHash
 * - GET  /api/v1/crypto/recover/challenge     — counselor lost device
 * - POST /api/v1/crypto/recover              — verify mnemonic via recoveryHash
 * - GET  /api/v1/crypto/pubkey/:counselorId  — FE mã hoá trước khi gửi message
 * - PATCH /api/v1/crypto/admin-reset         — supervisor+ reset khi quên cả
 *
 * Encryption mode (`CHAT_ENCRYPTION_MODE`) đọc từ env, không qua API.
 * BE-side `envelope` validation nằm trong chatSocket.ts (Phase 8.4).
 */
export function createCryptoRouter(dataSource: DataSource): Router {
  const router = Router();
  const service = new CryptoKeyService(dataSource);

  /**
   * GET /api/v1/crypto/setup/challenge
   * Counselor first login → nhận challenge làm salt cho Argon2id.
   */
  router.get(
    '/setup/challenge',
    requireAuth,
    THERAPIST_ONLY,
    asyncHandler(async (req, res) => {
      const counselorId = req.user!.id;
      const { challenge, expiresAt } = await service.issueChallenge(counselorId);
      const signature = CryptoKeyService.signChallenge(challenge);
      res.json({
        challenge,
        signature,
        expiresAt,
        mode: appEnv.CHAT_ENCRYPTION_MODE,
      });
    }),
  );

  /**
   * POST /api/v1/crypto/setup
   * Save X25519 + Ed25519 public key + SHA256(mnemonic) recovery hash.
   *
   * Flow:
   * 1. FE deriveArgon2(passphrase, challenge) → seed
   * 2. FE seed → BIP39 mnemonic (12 từ) → display to counselor
   * 3. FE seed → X25519 + Ed25519 keypair
   * 4. FE compute recoveryHash = SHA256(mnemonic)
   * 5. FE POST { publicKey, signingPublicKey, recoveryHash }
   * 6. BE save, audit 'crypto_setup'
   */
  router.post(
    '/setup',
    requireAuth,
    THERAPIST_ONLY,
    validate({ body: setupSchema }),
    asyncHandler(async (req, res) => {
      const counselorId = req.user!.id;
      const body = req.body as z.infer<typeof setupSchema>;

      const result = await service.setupKey({
        counselorId,
        publicKey: Buffer.from(body.publicKey, 'base64'),
        signingPublicKey: Buffer.from(body.signingPublicKey, 'base64'),
        recoveryHash: Buffer.from(body.recoveryHash, 'base64'),
        isRotation: body.isRotation,
      });

      res.status(201).json({ keyId: result.keyId });
    }),
  );

  /**
   * GET /api/v1/crypto/recover/challenge
   * Counselor mất device → nhận challenge mới (lưu ý: challenge ở đây chỉ để
   * verify counselor với BE; recoveryHash verify là bước tiếp theo).
   */
  router.get(
    '/recover/challenge',
    requireAuth,
    THERAPIST_ONLY,
    asyncHandler(async (req, res) => {
      const counselorId = req.user!.id;
      const { challenge, expiresAt } = await service.issueChallenge(counselorId);
      const signature = CryptoKeyService.signChallenge(challenge);
      res.json({ challenge, signature, expiresAt });
    }),
  );

  /**
   * POST /api/v1/crypto/recover
   * Verify mnemonic (qua recoveryHash) → cho phép counselor dùng lại keypair
   * trên device mới.
   */
  router.post(
    '/recover',
    requireAuth,
    THERAPIST_ONLY,
    validate({ body: recoverSchema }),
    asyncHandler(async (req, res) => {
      const counselorId = req.user!.id;
      const body = req.body as z.infer<typeof recoverSchema>;

      const result = await service.verifyRecovery({
        counselorId,
        publicKey: Buffer.from(body.publicKey, 'base64'),
        recoveryHash: Buffer.from(body.recoveryHash, 'base64'),
      });

      res.json({ keyId: result.keyId });
    }),
  );

  /**
   * GET /api/v1/crypto/pubkey/:counselorId
   * Lookup public key để FE mã hoá. Trả 404 nếu counselor chưa setup E2E
   * (FE sẽ fallback plaintext theo mode).
   */
  router.get(
    '/pubkey/:id',
    requireAuth,
    validate({ params: counselorIdParam }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as z.infer<typeof counselorIdParam>;
      const key = await service.getPublicKey(id);
      if (!key) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Counselor chưa setup E2E key');
      }
      res.json({ ...key, mode: appEnv.CHAT_ENCRYPTION_MODE });
    }),
  );

  /**
   * PATCH /api/v1/crypto/admin-reset
   * Supervisor/admin reset key cho counselor quên cả passphrase lẫn mnemonic.
   * History chat cũ giữ ciphertext, audit `crypto_admin_reset`.
   */
  router.patch(
    '/admin-reset',
    requireAuth,
    SUPERVISOR_OR_ADMIN,
    validate({ body: adminResetSchema }),
    asyncHandler(async (req, res) => {
      const supervisorId = req.user!.id;
      const body = req.body as z.infer<typeof adminResetSchema>;
      await service.adminReset(body.counselorId, supervisorId);
      res.json({ ok: true });
    }),
  );

  return router;
}

// Re-export schema để dùng ở verify script.
export {
  challengeResponseSchema,
  setupSchema as cryptoSetupSchema,
  recoverSchema as cryptoRecoverSchema,
};
