/**
 * Unit test — chính sách mã hoá tin nhắn chat (`message:send`).
 *
 * Bao phủ 2 nhánh của handler:
 * - **plaintext**: thread `care` chặn khi CẢ HAI bên đã setup E2E key
 *   (`ENCRYPTION_REQUIRED`), độc lập với `CHAT_ENCRYPTION_MODE`.
 * - **envelope**: bắt buộc chữ ký 64 bytes (`INVALID_SIGNATURE`) và khoá gửi
 *   phải thuộc về user đang đăng nhập (`KEY_MISMATCH`).
 *
 * `chatService` / `cryptoKeyService` / `io` đều là stub → không cần DB,
 * không cần socket server thật.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  handleMessageSend,
  serializeMessage,
  type AckResponse,
  type MessageSendPayload,
} from '../../src/modules/chat/infrastructure/chatMessageSend.js';
import { env as appEnv } from '../../src/config/env.js';
import { ERROR_CODES } from '../../src/core/errors/AppError.js';

const CLIENT_ID = 'u-enc-client';
const COUNSELOR_ID = 'u-enc-counselor';
const SUPERVISOR_ID = 'u-enc-supervisor';
const THREAD_ID = 'ct-enc-1';
const KEY_ID = 'uek-sender-1';

const SIGNATURE_64 = Buffer.alloc(64, 7);
const CIPHERTEXT = Buffer.alloc(32, 1);
const NONCE = Buffer.alloc(24, 2);

interface ThreadStub {
  id: string;
  kind: 'care' | 'supervision';
  clientId: string;
  counselorId: string | null;
  supervisorId: string | null;
  clientAlias: string;
  encryptionMode?: 'plaintext';
}

const careThread: ThreadStub = {
  id: THREAD_ID,
  kind: 'care',
  clientId: CLIENT_ID,
  counselorId: COUNSELOR_ID,
  supervisorId: null,
  clientAlias: 'ABCD',
};

const learningThread: ThreadStub = {
  ...careThread,
  id: 'session-chat-1',
  encryptionMode: 'plaintext',
};

const supervisionThread: ThreadStub = {
  id: THREAD_ID,
  kind: 'supervision',
  clientId: CLIENT_ID,
  counselorId: null,
  supervisorId: SUPERVISOR_ID,
  clientAlias: 'ABCD',
};

interface Stubs {
  chatService: {
    assertCanMessage: ReturnType<typeof vi.fn>;
    findMessageByClientId: ReturnType<typeof vi.fn>;
    saveMessage: ReturnType<typeof vi.fn>;
    saveEncryptedMessage: ReturnType<typeof vi.fn>;
  };
  cryptoKeyService: {
    hasKey: ReturnType<typeof vi.fn>;
    getKeyById: ReturnType<typeof vi.fn>;
  };
  emit: ReturnType<typeof vi.fn<(room: string, event: string, data: unknown) => void>>;
}

/** Stub mặc định: user chưa có key, thread `care`, message lưu thành công. */
function createStubs(thread: ThreadStub = careThread): Stubs {
  return {
    chatService: {
      assertCanMessage: vi.fn(() => Promise.resolve(thread)),
      findMessageByClientId: vi.fn(() => Promise.resolve(null)),
      saveMessage: vi.fn(() =>
        Promise.resolve({
          id: 'cm-1',
          threadId: thread.id,
          senderId: CLIENT_ID,
          senderRole: 'client',
          body: 'xin chao',
          clientMessageId: null,
          readAt: null,
          ciphertext: null,
          nonce: null,
          senderPubkeyId: null,
          signature: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      ),
      saveEncryptedMessage: vi.fn(() =>
        Promise.resolve({
          id: 'cm-enc-1',
          threadId: thread.id,
          senderId: CLIENT_ID,
          senderRole: 'client',
          body: null,
          clientMessageId: null,
          readAt: null,
          ciphertext: CIPHERTEXT,
          nonce: NONCE,
          senderPubkeyId: KEY_ID,
          signature: SIGNATURE_64,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      ),
    },
    cryptoKeyService: {
      hasKey: vi.fn(() => Promise.resolve(false)),
      getKeyById: vi.fn((keyId: string) =>
        Promise.resolve(keyId === KEY_ID ? { keyId: KEY_ID, userId: CLIENT_ID } : null),
      ),
    },
    emit: vi.fn<(room: string, event: string, data: unknown) => void>(),
  };
}

async function run(
  stubs: Stubs,
  payload: MessageSendPayload,
  userId: string = CLIENT_ID,
): Promise<AckResponse> {
  let ack: AckResponse | undefined;
  await handleMessageSend({
    chatService: stubs.chatService as never,
    cryptoKeyService: stubs.cryptoKeyService as never,
    userId,
    payload,
    emit: stubs.emit,
    ack: (res) => {
      ack = res;
    },
  });
  if (!ack) throw new Error('ack khong duoc goi');
  return ack;
}

const originalMode = appEnv.CHAT_ENCRYPTION_MODE;

afterEach(() => {
  appEnv.CHAT_ENCRYPTION_MODE = originalMode;
});

describe('message:send — plaintext theo chinh sach ma hoa', () => {
  it('phòng eLearning lưu trực tiếp dù forced và hai bên có khóa', async () => {
    appEnv.CHAT_ENCRYPTION_MODE = 'forced';
    const stubs = createStubs(learningThread);
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);
    const ack = await run(stubs, { threadId: learningThread.id, body: 'xin chao' });
    expect(ack.ok).toBe(true);
    expect(stubs.chatService.saveMessage).toHaveBeenCalled();
    expect(stubs.cryptoKeyService.hasKey).not.toHaveBeenCalled();
  });
  it('thread `care`, ca hai ben deu co key → chan plaintext (ENCRYPTION_REQUIRED)', async () => {
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);

    const ack = await run(stubs, { threadId: THREAD_ID, body: 'xin chao' });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe(ERROR_CODES.ENCRYPTION_REQUIRED);
    expect(ack.error).toBeTruthy();
    // KHONG ghi DB, KHONG broadcast.
    expect(stubs.chatService.saveMessage).not.toHaveBeenCalled();
    expect(stubs.emit).not.toHaveBeenCalled();
  });

  it('thread `care`, chi nguoi gui co key → plaintext duoc chap nhan va luu', async () => {
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockImplementation((userId: string) =>
      Promise.resolve(userId === CLIENT_ID),
    );

    const ack = await run(stubs, { threadId: THREAD_ID, body: 'xin chao' });

    expect(ack.ok).toBe(true);
    expect(stubs.chatService.saveMessage).toHaveBeenCalledTimes(1);
    expect(stubs.emit).toHaveBeenCalledTimes(1);
  });

  it('thread `supervision` → plaintext duoc chap nhan du ca hai ben deu co key', async () => {
    const stubs = createStubs(supervisionThread);
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);

    const ack = await run(stubs, { threadId: THREAD_ID, body: 'xin chao' }, SUPERVISOR_ID);

    expect(ack.ok).toBe(true);
    expect(stubs.chatService.saveMessage).toHaveBeenCalledTimes(1);
  });

  it('CHAT_ENCRYPTION_MODE=off KHONG cho plaintext qua được khi ca hai ben co key', async () => {
    appEnv.CHAT_ENCRYPTION_MODE = 'off';
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);

    const ack = await run(stubs, { threadId: THREAD_ID, body: 'xin chao' });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe(ERROR_CODES.ENCRYPTION_REQUIRED);
    expect(stubs.chatService.saveMessage).not.toHaveBeenCalled();
    expect(stubs.emit).not.toHaveBeenCalled();
  });
});

describe('message:send — envelope (E2E)', () => {
  const envelope = {
    ciphertext: CIPHERTEXT.toString('base64'),
    nonce: NONCE.toString('base64'),
    senderPubkeyId: KEY_ID,
    signature: SIGNATURE_64.toString('base64'),
  };

  it('envelope co chu ky hop le → luu kem chu ky va broadcast kem chu ky', async () => {
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);

    const ack = await run(stubs, { threadId: THREAD_ID, envelope });

    expect(ack.ok).toBe(true);
    expect(stubs.chatService.saveEncryptedMessage).toHaveBeenCalledTimes(1);

    const savedEnvelope = stubs.chatService.saveEncryptedMessage.mock.calls[0]![2];
    expect(Buffer.from(savedEnvelope.signature)).toEqual(SIGNATURE_64);

    // Tin nhắn broadcast ra room cung phai co chu ky.
    expect(ack.message?.signature).toBe(SIGNATURE_64.toString('base64'));
    const emitted = stubs.emit.mock.calls[0]![2] as { message: { signature: string | null } };
    expect(emitted.message.signature).toBe(SIGNATURE_64.toString('base64'));
  });

  it('senderPubkeyId thuoc user khac → KEY_MISMATCH, KHONG luu', async () => {
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);
    stubs.cryptoKeyService.getKeyById.mockResolvedValue({
      keyId: KEY_ID,
      userId: COUNSELOR_ID,
    });
    const ack = await run(stubs, { threadId: THREAD_ID, envelope });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('KEY_MISMATCH');
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
    expect(stubs.emit).not.toHaveBeenCalled();
  });

  it('senderPubkeyId khong ton tai → KEY_MISMATCH, KHONG luu', async () => {
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);
    stubs.cryptoKeyService.getKeyById.mockResolvedValue(null);

    const ack = await run(stubs, { threadId: THREAD_ID, envelope });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('KEY_MISMATCH');
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
  });

  it('envelope thieu chu ky → INVALID_SIGNATURE, KHONG luu', async () => {
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);

    const ack = await run(stubs, {
      threadId: THREAD_ID,
      envelope: { ...envelope, signature: undefined },
    });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('INVALID_SIGNATURE');
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
    expect(stubs.emit).not.toHaveBeenCalled();
  });

  it('envelope chi ky 32 byte → INVALID_SIGNATURE, KHONG luu', async () => {
    const stubs = createStubs();
    stubs.cryptoKeyService.hasKey.mockResolvedValue(true);

    const ack = await run(stubs, {
      threadId: THREAD_ID,
      envelope: { ...envelope, signature: Buffer.alloc(32, 3).toString('base64') },
    });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('INVALID_SIGNATURE');
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
  });
});

describe('serializeMessage — chu ky', () => {
  it('tin nhan plaintext → signature null', () => {
    const serialized = serializeMessage({
      id: 'cm-2',
      threadId: THREAD_ID,
      senderId: CLIENT_ID,
      senderRole: 'client',
      body: 'hi',
      clientMessageId: null,
      readAt: null,
      ciphertext: null,
      nonce: null,
      senderPubkeyId: null,
      signature: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(serialized.signature).toBeNull();
  });

  it('tin nhan ma hoa → signature base64', () => {
    const serialized = serializeMessage({
      id: 'cm-3',
      threadId: THREAD_ID,
      senderId: CLIENT_ID,
      senderRole: 'client',
      body: null,
      clientMessageId: null,
      readAt: null,
      ciphertext: CIPHERTEXT,
      nonce: NONCE,
      senderPubkeyId: KEY_ID,
      signature: SIGNATURE_64,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(serialized.signature).toBe(SIGNATURE_64.toString('base64'));
    expect(serialized.senderPubkeyId).toBe(KEY_ID);
  });
});
