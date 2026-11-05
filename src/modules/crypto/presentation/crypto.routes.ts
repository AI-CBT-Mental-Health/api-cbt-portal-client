import { Router } from 'express';
import { z } from 'zod';
import { type Db } from '../../../database/db.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { env as appEnv } from '../../../config/env.js';
import { CryptoKeyService } from '../domain/cryptoKeyService.js';
import { KeyStatusService } from '../application/keyStatusService.js';
import { MessageKeyService } from '../application/messageKeyService.js';

const CLIENT_OR_THERAPIST = roleGuard('client', 'therapist');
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
  userId: z.string().min(1).max(64),
});

const userIdParam = z.object({
  id: z.string().min(1).max(64),
});

const threadIdParam = z.object({
  threadId: z.string().min(1).max(64),
});

/**
 * Crypto REST routes — E2E key cho cả client và bác sĩ.
 *
 * - GET  /api/v1/crypto/setup/challenge       — sinh challenge (salt Argon2id)
 * - POST /api/v1/crypto/setup                — lưu pubKey + recoveryHash
 * - GET  /api/v1/crypto/recover/challenge     — user mất device
 * - POST /api/v1/crypto/recover              — verify mnemonic qua recoveryHash
 * - GET  /api/v1/crypto/pubkey/:userId       — FE mã hoá trước khi gửi message
 * - GET  /api/v1/crypto/me                   — trạng thái khoá của chính mình
 * - GET  /api/v1/crypto/thread/:threadId/status — trạng thái khoá của thread
 * - PATCH /api/v1/crypto/admin-reset         — supervisor+ reset khi quên cả
 *
 * Chế độ mã hoá toàn cục không qua API; quy tắc bắt buộc mã hoá nằm ở
 * `domain/e2ePolicy.ts` (dựa trên việc hai bên đã có khoá hay chưa).
 */
export function createCryptoRouter(db: Db): Router {
  const router = Router();
  const service = new CryptoKeyService(db);
  const keyStatus = new KeyStatusService(db);
  const messageKeys = new MessageKeyService(db);

  /**
   * GET /api/v1/crypto/setup/challenge
   * User lần đầu thiết lập khoá → nhận challenge làm salt cho Argon2id.
   */
  router.get(
    '/setup/challenge',
    requireAuth,
    CLIENT_OR_THERAPIST,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { challenge, expiresAt } = await service.issueChallenge(userId);
      const signature = CryptoKeyService.signChallenge(challenge);
      res.json({ challenge, signature, expiresAt, mode: appEnv.CHAT_ENCRYPTION_MODE });
    }),
  );

  /**
   * POST /api/v1/crypto/setup
   * Save X25519 + Ed25519 public key + SHA256(mnemonic) recovery hash.
   *
   * Flow:
   * 1. FE deriveArgon2(passphrase, challenge) → seed
   * 2. FE seed → BIP39 mnemonic (12 từ) → display to user
   * 3. FE seed → X25519 + Ed25519 keypair
   * 4. FE compute recoveryHash = SHA256(mnemonic)
   * 5. FE POST { publicKey, signingPublicKey, recoveryHash }
   * 6. BE save, audit 'crypto_setup'
   */
  router.post(
    '/setup',
    requireAuth,
    CLIENT_OR_THERAPIST,
    validate({ body: setupSchema }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const body = req.body as z.infer<typeof setupSchema>;

      const result = await service.setupKey({
        userId,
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
   * User mất device → nhận challenge mới (lưu ý: challenge ở đây chỉ để
   * verify user với BE; recoveryHash verify là bước tiếp theo).
   */
  router.get(
    '/recover/challenge',
    requireAuth,
    CLIENT_OR_THERAPIST,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { challenge, expiresAt } = await service.issueChallenge(userId);
      const signature = CryptoKeyService.signChallenge(challenge);
      res.json({ challenge, signature, expiresAt });
    }),
  );

  /**
   * POST /api/v1/crypto/recover
   * Verify mnemonic (qua recoveryHash) → cho phép user dùng lại keypair
   * trên device mới.
   */
  router.post(
    '/recover',
    requireAuth,
    CLIENT_OR_THERAPIST,
    validate({ body: recoverSchema }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const body = req.body as z.infer<typeof recoverSchema>;

      const result = await service.verifyRecovery({
        userId,
        publicKey: Buffer.from(body.publicKey, 'base64'),
        recoveryHash: Buffer.from(body.recoveryHash, 'base64'),
      });

      res.json({ keyId: result.keyId });
    }),
  );

  /**
   * GET /api/v1/crypto/pubkey/:userId
   * Lookup public key để FE mã hoá. Trả 404 nếu user chưa setup E2E.
   *
   * `:id` là **userId** (client hoặc bác sĩ) — cả hai dùng chung bảng
   * `user_e2e_keys`.
   */
  router.get(
    '/pubkey/:id',
    requireAuth,
    validate({ params: userIdParam }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as z.infer<typeof userIdParam>;
      const key = await service.getPublicKey(id);
      if (!key) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Người dùng chưa setup E2E key');
      }
      res.json({ ...key, mode: appEnv.CHAT_ENCRYPTION_MODE });
    }),
  );

  /**
   * GET /api/v1/crypto/me
   * Trạng thái khoá của chính người gọi — FE dùng để biết có cần setup
   * hay không (thay vì gọi `/pubkey/:id` cho chính mình).
   */
  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const key = await service.getPublicKey(userId);
      if (!key) {
        res.json({
          hasKey: false,
          keyId: null,
          publicKey: null,
          signingPublicKey: null,
          keyCreation: null,
        });
        return;
      }
      res.json({
        hasKey: true,
        keyId: key.keyId,
        publicKey: key.publicKey,
        signingPublicKey: key.signingPublicKey,
        keyCreation: key.keyCreation,
      });
    }),
  );

  /**
   * GET /api/v1/crypto/thread/:threadId/status
   * Trạng thái khoá E2E của thread theo góc nhìn của người gọi.
   */
  router.get(
    '/thread/:threadId/status',
    requireAuth,
    validate({ params: threadIdParam }),
    asyncHandler(async (req, res) => {
      const { threadId } = req.params as z.infer<typeof threadIdParam>;
      const status = await keyStatus.getThreadStatus(threadId, req.user!.id, req.user!.role);
      res.json(status);
    }),
  );

  /**
   * GET /api/v1/crypto/thread/:threadId/recipients
   * Danh sách người nhận mà sender nên wrap content key (CK) cho.
   *
   * ## Nội dung trả về
   *
   * - Bạn kia trong thread (client ↔ bác sĩ, hoặc client ↔ giám sát viên).
   * - Các supervisor **được phân công** cho client (lớp escrow/compliance) —
   *   họ cần wrap để đọc được nội dung mã hoá khi giám sát.
   *
   * Admin KHÔNG bao giờ xuất hiện trong danh sách này.
   *
   * Chỉ thành viên của thread mới gọi được — supervisor/admin quan sát thread
   * `care` (không phải thành viên) không cần danh sách này.
   */
  router.get(
    '/thread/:threadId/recipients',
    requireAuth,
    validate({ params: threadIdParam }),
    asyncHandler(async (req, res) => {
      const { threadId } = req.params as z.infer<typeof threadIdParam>;
      const userId = req.user!.id;

      // Chỉ thành viên thread được hỏi danh sách người nhận.
      const thread = await messageKeys.getThreadForMembers(threadId);
      if (!thread || !MessageKeyService.isThreadMember(thread, userId)) {
        throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải thành viên của thread này');
      }

      const result = await messageKeys.resolveRecipients(threadId, userId);
      res.json({
        threadId,
        recipients: result.recipients,
        /**
         * User id được KỲ VỌNG có wrap (kể cả người chưa setup key).
         *
         * FE dùng danh sách này để biết: nếu 1 người nhận không có public key
         * → chỉ có thể gửi plaintext cho họ (nhãn "Chưa mã hoá").
         */
        expectedUserIds: result.expectedUserIds,
        droppedSupervisorCount: result.droppedSupervisorIds.length,
      });
    }),
  );

  /**
   * PATCH /api/v1/crypto/admin-reset
   * Supervisor/admin reset key cho user quên cả passphrase lẫn mnemonic.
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
      await service.adminReset(body.userId, supervisorId);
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
