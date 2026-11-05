/**
 * Xử lý event `message:send` của chat socket.
 *
 * ## Vì sao tách khỏi `chatSocket.ts`
 *
 * `chatSocket.ts` là gateway (socket.io) — cần server thật để test. Logic
 * "nhận envelope / plaintext, kiểm tra chữ ký, kiểm tra quyền mã hoá, lưu,
 * broadcast" thì không cần socket thật → tách ra đây để unit test được với
 * `chatService` / `cryptoKeyService` / `io` giả.
 *
 * `chatSocket.ts` chỉ gọi `handleMessageSend()` — không lặp lại logic.
 */
import { logger } from '../../../core/logger/logger.js';
import { env as appEnv } from '../../../config/env.js';
import { resolveSendPolicy } from '../domain/chatEncryptionPolicy.js';
import type { ChatService, ChatMessageRecord } from '../domain/chatService.js';

/** Envelope E2E gửi từ client. */
export interface MessageEnvelopePayload {
  /** XChaCha20-Poly1305 ciphertext, base64. */
  ciphertext: string;
  /** 24-byte nonce, base64. */
  nonce: string;
  /** ID cua key row ma sender su dung (de receiver lay pubKey verify). */
  senderPubkeyId: string;
  /** Chu ky Ed25519 cua sender, base64 — dung 64 bytes. */
  signature?: string;
}

export interface MessageSendPayload {
  threadId: string;
  /** Phase 7: plaintext body. Phase 8: omit va dung `envelope` thay the. */
  body?: string;
  /** Phase 8: E2E envelope (ciphertext + nonce + sender pubkey + chu ky). */
  envelope?: MessageEnvelopePayload;
  clientMessageId?: string;
}

export interface AckResponse {
  ok: boolean;
  error?: string;
  /** Ma loi machine-readable — FE dua vao de xu ly nhanh. */
  code?: string;
  message?: SerializedMessage;
  deduped?: boolean;
  threadId?: string;
  alias?: string;
  /** `care` hoac `supervision` — FE dung de hien thi badge "Kenh giam sat". */
  kind?: 'care' | 'supervision';
  /** `observer` = supervisor/admin chi doc. */
  access?: 'member' | 'observer';
}

export interface SerializedMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderRole: 'client' | 'counselor' | 'supervisor';
  body: string | null;
  clientMessageId: string | null;
  readAt: string | null;
  /** Phase 8 fields (NULL neu plaintext). */
  ciphertext: string | null;
  nonce: string | null;
  signature: string | null;
  senderPubkeyId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Serialize ChatMessage for socket emission. */
export function serializeMessage(msg: ChatMessageRecord): SerializedMessage {
  return {
    id: msg.id,
    threadId: msg.threadId,
    senderId: msg.senderId,
    senderRole: msg.senderRole,
    body: msg.body,
    clientMessageId: msg.clientMessageId,
    readAt: msg.readAt,
    ciphertext: msg.ciphertext ? Buffer.from(msg.ciphertext).toString('base64') : null,
    nonce: msg.nonce ? Buffer.from(msg.nonce).toString('base64') : null,
    signature: msg.signature ? Buffer.from(msg.signature).toString('base64') : null,
    senderPubkeyId: msg.senderPubkeyId,
    createdAt: msg.createdAt,
    updatedAt: msg.updatedAt,
  };
}

/** Phan cua `CryptoKeyService` can dung cho viec xac minh envelope. */
export interface ChatKeyService {
  hasKey(userId: string): Promise<boolean>;
  getKeyById(keyId: string): Promise<{ keyId: string; userId: string } | null>;
}

export interface MessageSendDeps {
  chatService: ChatService;
  cryptoKeyService: ChatKeyService;
  /** User da xac thuc qua JWT (socket.data.userId). */
  userId: string;
  payload: MessageSendPayload;
  /** Broadcast vao room — `io.to(room).emit(event, data)`. */
  emit: (room: string, event: string, data: unknown) => void;
  ack?: (res: AckResponse) => void;
}

/**
 * Xử lý 1 lần gửi tin.
 *
 * Luồng:
 * 1. Idempotency theo `clientMessageId`.
 * 2. `assertCanMessage` — user phai la thanh vien cua thread.
 * 3. Nhanh `envelope` → bat buoc chu ky 64 bytes + khoa gui thuoc ve user.
 * 4. Nhanh `body` plaintext → ap chinh sach ma hoa E2E (chan `care` khi ca hai
 *    ben deu da co khoa) truocc khi ghi DB hoac broadcast.
 */
export async function handleMessageSend({
  chatService,
  cryptoKeyService,
  userId,
  payload,
  emit,
  ack,
}: MessageSendDeps): Promise<void> {
  try {
    const { threadId, body, envelope, clientMessageId } = payload;

    if (!threadId) {
      if (ack) ack({ ok: false, code: 'VALIDATION_ERROR', error: 'threadId is required' });
      return;
    }

    // Idempotency check (ca 2 dang deu dung clientMessageId)
    if (clientMessageId) {
      const existing = await chatService.findMessageByClientId(clientMessageId);
      if (existing) {
        logger.debug({ clientMessageId }, 'WS message:send idempotent dup');
        if (ack) ack({ ok: true, message: serializeMessage(existing), deduped: true });
        return;
      }
    }

    const thread = await chatService.assertCanMessage(threadId, userId);

    // ── Phase 8: encrypted message path ────────────────────────────────────
    if (envelope) {
      if (appEnv.CHAT_ENCRYPTION_MODE === 'off') {
        if (ack)
          ack({
            ok: false,
            code: 'ENCRYPTION_MODE_DISABLED',
            error: 'CHAT_ENCRYPTION_MODE=off khong chap nhan envelope',
          });
        return;
      }
      if (!envelope.ciphertext || !envelope.nonce || !envelope.senderPubkeyId) {
        if (ack)
          ack({
            ok: false,
            code: 'VALIDATION_ERROR',
            error: 'Envelope thieu ciphertext/nonce/senderPubkeyId',
          });
        return;
      }

      let ciphertext: Buffer;
      let nonce: Buffer;
      let signature: Buffer;
      try {
        ciphertext = Buffer.from(envelope.ciphertext, 'base64');
        nonce = Buffer.from(envelope.nonce, 'base64');
        signature = Buffer.from(envelope.signature ?? '', 'base64');
      } catch {
        if (ack)
          ack({
            ok: false,
            code: 'VALIDATION_ERROR',
            error: 'Envelope ciphertext/nonce/signature khong phai base64',
          });
        return;
      }

      // Chu ky Ed25519 — bat buoc dung 64 bytes.
      if (signature.length !== 64) {
        if (ack)
          ack({
            ok: false,
            code: 'INVALID_SIGNATURE',
            error: 'Thieu hoac sai chu ky tin nhan',
          });
        return;
      }

      // Kiem tra so huu khoa gui — KHONG tin id client gui len (chong IDOR).
      const senderKey = await cryptoKeyService.getKeyById(envelope.senderPubkeyId);
      if (!senderKey || senderKey.userId !== userId) {
        if (ack)
          ack({
            ok: false,
            code: 'KEY_MISMATCH',
            error: 'Khoa gui tin khong thuoc ve tai khoan nay',
          });
        return;
      }

      // Verify senderPubkeyId belongs to this user (chong IDOR).
      const senderHasKey = await cryptoKeyService.hasKey(userId);
      if (!senderHasKey) {
        if (ack) ack({ ok: false, error: 'Sender chua setup E2E key', code: 'NO_KEY' });
        return;
      }

      const message = await chatService.saveEncryptedMessage(
        thread,
        userId,
        { ciphertext, nonce, senderPubkeyId: envelope.senderPubkeyId, signature },
        clientMessageId,
      );

      emit(`thread:${threadId}`, 'message:new', {
        thread: { id: thread.id, clientAlias: thread.clientAlias, kind: thread.kind },
        message: serializeMessage(message),
      });
      if (ack) ack({ ok: true, message: serializeMessage(message) });
      return;
    }

    // ── Phase 7: plaintext fallback ─────────────────────────────────────────
    if (appEnv.CHAT_ENCRYPTION_MODE === 'forced') {
      if (ack)
        ack({
          ok: false,
          error: 'CHAT_ENCRYPTION_MODE=forced: phai gui envelope',
          code: 'ENCRYPTION_REQUIRED',
        });
      return;
    }

    // Chinh sach E2E: thread `care` khi CA HAI ben da setup key → phai ma hoa.
    // Quyet dinh nay KHONG phu thuoc `CHAT_ENCRYPTION_MODE`.
    const verdict = await resolveSendPolicy(thread, userId, cryptoKeyService);
    if (!verdict.allowPlaintext) {
      if (ack)
        ack({
          ok: false,
          code: verdict.code ?? 'ENCRYPTION_REQUIRED',
          error: verdict.reason,
        });
      return;
    }

    if (!body || typeof body !== 'string' || body.trim().length === 0) {
      if (ack) ack({ ok: false, code: 'VALIDATION_ERROR', error: 'Tin nhan rong' });
      return;
    }
    if (body.length > 4000) {
      if (ack)
        ack({
          ok: false,
          code: 'PAYLOAD_TOO_LARGE',
          error: 'Tin nhan qua dai (toi da 4000 ky tu)',
        });
      return;
    }

    const message = await chatService.saveMessage(thread, userId, body.trim(), clientMessageId);

    // Broadcast to all in room (including sender)
    emit(`thread:${threadId}`, 'message:new', {
      thread: { id: thread.id, clientAlias: thread.clientAlias, kind: thread.kind },
      message: serializeMessage(message),
    });

    if (ack) ack({ ok: true, message: serializeMessage(message) });
  } catch (err) {
    const msg = (err as Error).message;
    logger.error({ err: msg, userId }, 'WS message:send error');
    if (ack) ack({ ok: false, code: 'MESSAGE_SEND_FAILED', error: msg });
  }
}
