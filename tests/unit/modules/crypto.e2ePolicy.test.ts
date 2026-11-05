/**
 * Unit test — chính sách gửi tin E2E (`domain/e2ePolicy.ts`) và
 * `assertKeyOwner` của `CryptoKeyService`.
 *
 * Cả hai đều là logic thuần tuý / không cần DB thật:
 * - `evaluateSendPolicy` không đụng DB, không đọc env.
 * - `assertKeyOwner` chỉ cần một `db` giả (chuỗi `select().top(1).from().where()`).
 */
import { describe, expect, it } from 'vitest';

import {
  evaluateSendPolicy,
  type SendPolicyInput,
} from '../../../src/modules/crypto/domain/e2ePolicy.js';
import { CryptoKeyService } from '../../../src/modules/crypto/domain/cryptoKeyService.js';
import { ERROR_CODES } from '../../../src/core/errors/AppError.js';
import { type Db } from '../../../src/database/db.js';

const CLIENT_ID = 'u-e2e-policy-client';
const COUNSELOR_ID = 'u-e2e-policy-counselor';

function policy(overrides: Partial<SendPolicyInput> = {}): SendPolicyInput {
  return {
    kind: 'care',
    senderId: CLIENT_ID,
    clientId: CLIENT_ID,
    counselorId: COUNSELOR_ID,
    senderHasKey: false,
    peerHasKey: false,
    ...overrides,
  };
}

describe('evaluateSendPolicy — ma trận đầy đủ', () => {
  it('thread `supervision` luôn cho phép plaintext (kể cả khi cả hai đã có khoá)', () => {
    const result = evaluateSendPolicy(
      policy({ kind: 'supervision', senderHasKey: true, peerHasKey: true }),
    );
    expect(result.allowPlaintext).toBe(true);
    expect(result.code).toBeUndefined();
    expect(result.reason).toBeTruthy();
  });

  it('thread `care`, chưa ai có khoá → cho phép plaintext', () => {
    const result = evaluateSendPolicy(policy({ senderHasKey: false, peerHasKey: false }));
    expect(result.allowPlaintext).toBe(true);
    expect(result.code).toBeUndefined();
  });

  it('thread `care`, chỉ người gửi có khoá → cho phép plaintext', () => {
    const result = evaluateSendPolicy(policy({ senderHasKey: true, peerHasKey: false }));
    expect(result.allowPlaintext).toBe(true);
    expect(result.code).toBeUndefined();
  });

  it('thread `care`, chỉ bên kia có khoá → cho phép plaintext', () => {
    const result = evaluateSendPolicy(policy({ senderHasKey: false, peerHasKey: true }));
    expect(result.allowPlaintext).toBe(true);
    expect(result.code).toBeUndefined();
  });

  it('thread `care`, cả hai đã có khoá → CẤM plaintext + code ENCRYPTION_REQUIRED', () => {
    const result = evaluateSendPolicy(policy({ senderHasKey: true, peerHasKey: true }));
    expect(result.allowPlaintext).toBe(false);
    expect(result.code).toBe(ERROR_CODES.ENCRYPTION_REQUIRED);
    expect(result.reason).toBeTruthy();
  });

  it('hàm thuần tuý: cùng input → cùng output', () => {
    const input = policy({ senderHasKey: true, peerHasKey: true });
    expect(evaluateSendPolicy(input)).toEqual(evaluateSendPolicy(input));
  });

  it('không phụ thuộc `CHAT_ENCRYPTION_MODE` — mọi kết quả đều ổn định', () => {
    // Chính sách là quyết định nghiệp vụ, không phải cấu hình deployment.
    const before = process.env.CHAT_ENCRYPTION_MODE;
    process.env.CHAT_ENCRYPTION_MODE = 'off';
    const off = evaluateSendPolicy(policy({ senderHasKey: true, peerHasKey: true }));
    process.env.CHAT_ENCRYPTION_MODE = 'forced';
    const forced = evaluateSendPolicy(policy({ senderHasKey: true, peerHasKey: true }));
    if (before === undefined) delete process.env.CHAT_ENCRYPTION_MODE;
    else process.env.CHAT_ENCRYPTION_MODE = before;

    expect(off).toEqual(forced);
    expect(off.allowPlaintext).toBe(false);
  });
});

/**
 * `db` giả cho `CryptoKeyService` — chỉ cần chuỗi
 * `select().top(1).from().where()` trả về các row cho sẵn.
 */
function mockDb(rows: unknown[]): Db {
  const chain = {
    top: () => chain,
    from: () => chain,
    where: () => Promise.resolve(rows),
  };
  return { select: () => chain } as unknown as Db;
}

describe('CryptoKeyService.assertKeyOwner', () => {
  const keyRow = {
    id: 'uek-1',
    userId: CLIENT_ID,
    publicKey: Buffer.alloc(32, 1),
    signingPublicKey: Buffer.alloc(32, 2),
    keyCreation: '2026-01-01T00:00:00.000Z',
    recoveryHash: Buffer.alloc(32, 3),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    rotatedAt: null,
    rotationReason: null,
  };

  it('khoá thuộc về user → trả về thông tin khoá', async () => {
    const service = new CryptoKeyService(mockDb([keyRow]));
    const key = await service.assertKeyOwner('uek-1', CLIENT_ID);
    expect(key.keyId).toBe('uek-1');
    expect(key.userId).toBe(CLIENT_ID);
    // Key material trả về dạng base64.
    expect(key.publicKey).toBe(Buffer.alloc(32, 1).toString('base64'));
    expect(key.signingPublicKey).toBe(Buffer.alloc(32, 2).toString('base64'));
  });

  it('khoá thuộc user khác → ném FORBIDDEN (chặn IDOR)', async () => {
    const service = new CryptoKeyService(mockDb([keyRow]));
    await expect(service.assertKeyOwner('uek-1', COUNSELOR_ID)).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
      status: 403,
    });
  });

  it('khoá không tồn tại → ném NOT_FOUND', async () => {
    const service = new CryptoKeyService(mockDb([]));
    await expect(service.assertKeyOwner('uek-khong-ton-tai', CLIENT_ID)).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
      status: 404,
    });
  });
});
