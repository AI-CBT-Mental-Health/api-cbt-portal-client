/**
 * Unit test — envelope v2 (multi-recipient) trong `message:send`.
 *
 * Bao phủ:
 * - Envelope v2 hợp lệ → lưu message + lưu wraps.
 * - Wrap nhắm sai public key → `KEY_MISMATCH`.
 * - Wrap cho người nhận KHÔNG được phép → `FORBIDDEN`.
 * - Envelope v2 không có wrap → `VALIDATION_ERROR`.
 * - Không có `messageKeyService` → fail-closed.
 *
 * Tất cả service là stub → không cần DB.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  handleMessageSend,
  type AckResponse,
  type MessageEnvelopePayload,
  type MessageSendPayload,
} from '../../src/modules/chat/infrastructure/chatMessageSend.js';
import { env as appEnv } from '../../src/config/env.js';

const CLIENT_ID = 'u-v2-client';
const PEER_ID = 'u-v2-peer';
const SUPERVISOR_ID = 'u-v2-supervisor';
const THREAD_ID = 'ct-v2-1';
const SENDER_KEY_ID = 'uek-sender-1';

const SIGNATURE_64 = Buffer.alloc(64, 7);
const CIPHERTEXT = Buffer.alloc(32, 1);
const NONCE = Buffer.alloc(24, 2);

const careThread = {
  id: THREAD_ID,
  kind: 'care' as const,
  clientId: CLIENT_ID,
  counselorId: PEER_ID,
  supervisorId: null,
  clientAlias: 'ABCD',
};

/** 1 wrap hợp lệ (base64). */
function wrap(recipientUserId: string, recipientPubkeyId: string) {
  return {
    recipientUserId,
    recipientPubkeyId,
    ephemeralPubkey: Buffer.alloc(32, 9).toString('base64'),
    nonce: Buffer.alloc(24, 8).toString('base64'),
    wrappedKey: Buffer.alloc(48, 5).toString('base64'),
  };
}

function createStubs() {
  return {
    chatService: {
      assertCanMessage: vi.fn(() => Promise.resolve(careThread)),
      findMessageByClientId: vi.fn(() => Promise.resolve(null)),
      saveMessage: vi.fn(),
      saveEncryptedMessage: vi.fn(() =>
        Promise.resolve({
          id: 'cm-v2-1',
          threadId: THREAD_ID,
          senderId: CLIENT_ID,
          senderRole: 'client',
          body: null,
          clientMessageId: null,
          readAt: null,
          ciphertext: CIPHERTEXT,
          nonce: NONCE,
          senderPubkeyId: SENDER_KEY_ID,
          signature: SIGNATURE_64,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      ),
    },
    cryptoKeyService: {
      hasKey: vi.fn(() => Promise.resolve(true)),
      getKeyById: vi.fn((keyId: string) =>
        Promise.resolve(
          keyId === SENDER_KEY_ID ? { keyId: SENDER_KEY_ID, userId: CLIENT_ID } : null,
        ),
      ),
    },
    messageKeyService: {
      saveWraps: vi.fn(() => Promise.resolve(2)),
      findInvalidWrapTargets: vi.fn(() => Promise.resolve([])),
      getWrapForRecipient: vi.fn(() =>
        Promise.resolve({
          recipientUserId: CLIENT_ID,
          recipientPubkeyId: SENDER_KEY_ID,
          ephemeralPubkey: Buffer.alloc(32, 9),
          nonce: Buffer.alloc(24, 8),
          wrappedKey: Buffer.alloc(48, 5),
        }),
      ),
      resolveRecipients: vi.fn(() =>
        Promise.resolve({
          recipients: [{ userId: CLIENT_ID }, { userId: PEER_ID }, { userId: SUPERVISOR_ID }],
          droppedSupervisorIds: [],
          expectedUserIds: [CLIENT_ID, PEER_ID, SUPERVISOR_ID],
        }),
      ),
    },
    emit: vi.fn<(room: string, event: string, data: unknown) => void>(),
  };
}

type Stubs = ReturnType<typeof createStubs>;

async function run(
  stubs: Stubs,
  payload: MessageSendPayload,
  userId: string = CLIENT_ID,
): Promise<AckResponse> {
  let ack: AckResponse | undefined;
  await handleMessageSend({
    // `chatService` là class đầy đủ — stub chỉ implement phần dùng ở đây.
    chatService: stubs.chatService as never,
    cryptoKeyService: stubs.cryptoKeyService,
    messageKeyService: stubs.messageKeyService,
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

describe('message:send — envelope v2 (multi-recipient)', () => {
  const envelopeV2: MessageEnvelopePayload = {
    envelopeVersion: 2,
    contentCiphertext: CIPHERTEXT.toString('base64'),
    nonce: NONCE.toString('base64'),
    senderPubkeyId: SENDER_KEY_ID,
    signature: SIGNATURE_64.toString('base64'),
    wraps: [wrap(CLIENT_ID, SENDER_KEY_ID), wrap(PEER_ID, 'uek-peer-1')],
  };

  it('envelope v2 hợp lệ → lưu message + lưu wraps', async () => {
    const stubs = createStubs();

    const ack = await run(stubs, { threadId: THREAD_ID, envelope: envelopeV2 });

    expect(ack.ok).toBe(true);
    expect(stubs.chatService.saveEncryptedMessage).toHaveBeenCalledTimes(1);
    expect(stubs.messageKeyService.saveWraps).toHaveBeenCalledTimes(1);
    expect(stubs.messageKeyService.saveWraps).toHaveBeenCalledWith('cm-v2-1', envelopeV2.wraps);
  });

  it('wrap CỦA NGƯỜI GỬI được đính kèm vào message broadcast', async () => {
    const stubs = createStubs();

    const ack = await run(stubs, { threadId: THREAD_ID, envelope: envelopeV2 });

    expect(ack.message?.wrap?.recipientUserId).toBe(CLIENT_ID);
    expect(ack.message?.wrap?.wrappedKey).toBe(Buffer.alloc(48, 5).toString('base64'));
  });

  it('envelope v2 thiếu wrap → VALIDATION_ERROR, KHÔNG lưu', async () => {
    const stubs = createStubs();

    const ack = await run(stubs, {
      threadId: THREAD_ID,
      envelope: { ...envelopeV2, wraps: [] },
    });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('VALIDATION_ERROR');
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
    expect(stubs.messageKeyService.saveWraps).not.toHaveBeenCalled();
  });

  it('wrap nhắm sai public key → KEY_MISMATCH, KHÔNG lưu', async () => {
    const stubs = createStubs();
    stubs.messageKeyService.findInvalidWrapTargets.mockResolvedValue([
      wrap(PEER_ID, 'uek-peer-1'),
    ] as never);

    const ack = await run(stubs, { threadId: THREAD_ID, envelope: envelopeV2 });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('KEY_MISMATCH');
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
  });

  it('wrap cho người nhận KHÔNG được phép → FORBIDDEN, KHÔNG lưu', async () => {
    const stubs = createStubs();

    const ack = await run(stubs, {
      threadId: THREAD_ID,
      envelope: {
        ...envelopeV2,
        wraps: [...(envelopeV2.wraps ?? []), wrap('u-khong-hop-le', 'uek-khong-hop-le')],
      },
    });

    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('FORBIDDEN');
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
    expect(stubs.messageKeyService.saveWraps).not.toHaveBeenCalled();
  });

  it('thiếu messageKeyService → fail-closed (không lưu envelope v2)', async () => {
    const stubs = createStubs();
    let ack: AckResponse | undefined;
    await handleMessageSend({
      // `chatService` là class đầy đủ — stub chỉ implement phần dùng ở đây.
      chatService: stubs.chatService as never,
      cryptoKeyService: stubs.cryptoKeyService,
      userId: CLIENT_ID,
      payload: { threadId: THREAD_ID, envelope: envelopeV2 },
      emit: stubs.emit,
      ack: (res) => {
        ack = res;
      },
    });

    expect(ack?.ok).toBe(false);
    expect(stubs.chatService.saveEncryptedMessage).not.toHaveBeenCalled();
  });

  it('envelope v1 (legacy, không có wraps) vẫn chạy được — KHÔNG regression', async () => {
    const stubs = createStubs();

    const ack = await run(stubs, {
      threadId: THREAD_ID,
      envelope: {
        ciphertext: CIPHERTEXT.toString('base64'),
        nonce: NONCE.toString('base64'),
        senderPubkeyId: SENDER_KEY_ID,
        signature: SIGNATURE_64.toString('base64'),
      },
    });

    expect(ack.ok).toBe(true);
    expect(stubs.chatService.saveEncryptedMessage).toHaveBeenCalledTimes(1);
    expect(stubs.messageKeyService.saveWraps).not.toHaveBeenCalled();
  });
});
