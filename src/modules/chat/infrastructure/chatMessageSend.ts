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
import { assertChatSendQuota } from './chatRateLimit.js';
import { resolveSendPolicy } from '../domain/chatEncryptionPolicy.js';
import type { ChatService, ChatMessageRecord } from '../domain/chatService.js';

/** Envelope E2E gửi từ client. */
export interface MessageEnvelopePayload {
  /**
   * XChaCha20-Poly1305 ciphertext, base64.
   *
   * Bắt buộc với envelope **v1** (single-recipient). Với envelope **v2**
   * dùng `contentCiphertext` (và `ciphertext` có thể bỏ trống).
   */
  ciphertext?: string;
  /** 24-byte nonce, base64. */
  nonce: string;
  /** ID cua key row ma sender su dung (de receiver lay pubKey verify). */
  senderPubkeyId: string;
  /** Chu ky Ed25519 cua sender, base64 — dung 64 bytes. */
  signature?: string;
  /**
   * Phiên bản envelope. `1` = single-recipient (legacy), `2` = multi-recipient.
   *
   * Mặc định `1` để không làm hỏng client cũ.
   */
  envelopeVersion?: 1 | 2;
  /**
   * Body ciphertext (v2). Nếu có thì được ưu tiên hơn `ciphertext`.
   *
   * V2 vẫn dùng chung cột `ciphertext` trong DB → không cần migration thêm.
   */
  contentCiphertext?: string;
  /** Danh sách wrap CK cho từng người nhận (v2). */
  wraps?: MessageWrapPayload[];
}

/**
 * 1 wrap của content key (CK) cho 1 người nhận.
 *
 * CK được mã hoá bằng wrapping key = HKDF(X25519(myPriv, recipientPub),
 * salt=threadId, info='cbt-chat/v1/wrap').
 */
export interface MessageWrapPayload {
  /** User id của người nhận. */
  recipientUserId: string;
  /** Id của `user_e2e_keys` mà người nhận dùng để wrap. */
  recipientPubkeyId: string;
  /** Public key tạm (X25519) — 32 bytes, base64. */
  ephemeralPubkey: string;
  /** Nonce mã hoá CK — base64. */
  nonce: string;
  /** CK đã mã hoá — base64. */
  wrappedKey: string;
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
  /** Wrap CK cua nguoi nhan (envelope v2) — null neu khong co. */
  wrap: SerializedWrapPayload | null;
}

/** Wrap CK (da ma hoa) — wire format base64. */
export interface SerializedWrapPayload {
  recipientUserId: string;
  recipientPubkeyId: string;
  ephemeralPubkey: string;
  nonce: string;
  wrappedKey: string;
}

/** Serialize ChatMessage for socket emission. */
export function serializeMessage(
  msg: ChatMessageRecord,
  wrap?: SerializedWrapPayload | null,
): SerializedMessage {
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
    wrap: wrap ?? null,
  };
}

/** Chuyển wrap đã lưu (Buffer) sang wire format base64. */
function serializeWrap(wrap: StoredWrapLike | null): SerializedWrapPayload | null {
  if (!wrap) return null;
  return {
    recipientUserId: wrap.recipientUserId,
    recipientPubkeyId: wrap.recipientPubkeyId,
    ephemeralPubkey: wrap.ephemeralPubkey.toString('base64'),
    nonce: wrap.nonce.toString('base64'),
    wrappedKey: wrap.wrappedKey.toString('base64'),
  };
}

/** Phan cua `CryptoKeyService` can dung cho viec xac minh envelope. */
export interface ChatKeyService {
  hasKey(userId: string): Promise<boolean>;
  getKeyById(keyId: string): Promise<{ keyId: string; userId: string } | null>;
}

/**
 * Phần `MessageKeyService` mà `chatMessageSend` cần.
 *
 * Không import class thật để giữ `chatMessageSend` không phụ thuộc DB layer
 * (module này được unit test với service giả).
 */
export interface MessageKeyServiceLike {
  saveWraps(messageId: string, wraps: MessageWrapPayload[]): Promise<number>;
  findInvalidWrapTargets(wraps: MessageWrapPayload[]): Promise<MessageWrapPayload[]>;
  /** Wrap của riêng `recipientUserId` — dùng để đính kèm vào message gửi đi. */
  getWrapForRecipient(messageId: string, recipientUserId: string): Promise<StoredWrapLike | null>;
  /**
   * Danh sách user id được phép nhận wrap cho thread (2 thành viên +
   * supervisor escrow). Wrap cho user ngoài danh sách bị từ chối.
   */
  resolveRecipients(
    threadId: string,
    senderId: string,
  ): Promise<{
    recipients: { userId: string }[];
    droppedSupervisorIds: string[];
    expectedUserIds: string[];
  }>;
}

/** Wrap đã lưu (đã decode từ DB) — chỉ dùng để serialize. */
export interface StoredWrapLike {
  recipientUserId: string;
  recipientPubkeyId: string;
  ephemeralPubkey: Buffer;
  nonce: Buffer;
  wrappedKey: Buffer;
}

export interface MessageSendDeps {
  chatService: ChatService;
  cryptoKeyService: ChatKeyService;
  /**
   * Quản lý wrap CK (multi-recipient E2E) — `null` nếu tầng này chưa bật.
   *
   * Khi có envelope v2 (`wraps` + `contentCiphertext`), wraps được lưu kèm
   * tin nhắn. Không có service ⇒ envelope v2 bị từ chối (fail-closed).
   */
  messageKeyService?: MessageKeyServiceLike;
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
  messageKeyService,
  userId,
  payload,
  emit,
  ack,
}: MessageSendDeps): Promise<void> {
  try {
    await assertChatSendQuota(userId);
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
            error: 'Chế độ tin nhắn hiện tại không chấp nhận gói dữ liệu mã hóa',
          });
        return;
      }
      if (!envelope.ciphertext && !envelope.contentCiphertext) {
        if (ack)
          ack({
            ok: false,
            code: 'VALIDATION_ERROR',
            error: 'Envelope thieu ciphertext/contentCiphertext',
          });
        return;
      }
      if (!envelope.nonce || !envelope.senderPubkeyId) {
        if (ack)
          ack({
            ok: false,
            code: 'VALIDATION_ERROR',
            error: 'Envelope thieu nonce/senderPubkeyId',
          });
        return;
      }

      // ── Envelope v2: multi-recipient (content key + per-recipient wrap) ────
      const isV2 = envelope.envelopeVersion === 2 || Array.isArray(envelope.wraps);

      // Body ciphertext: v2 dùng `contentCiphertext`, v1 dùng `ciphertext`.
      const bodyCiphertextB64 = envelope.contentCiphertext ?? envelope.ciphertext;
      if (!bodyCiphertextB64) {
        if (ack)
          ack({
            ok: false,
            code: 'VALIDATION_ERROR',
            error: 'Envelope thieu ciphertext/contentCiphertext',
          });
        return;
      }

      let ciphertext: Buffer;
      let nonce: Buffer;
      let signature: Buffer;
      try {
        ciphertext = Buffer.from(bodyCiphertextB64, 'base64');
        nonce = Buffer.from(envelope.nonce, 'base64');
        signature = Buffer.from(envelope.signature ?? '', 'base64');
      } catch {
        if (ack)
          ack({
            ok: false,
            code: 'VALIDATION_ERROR',
            error: 'Nội dung mã hóa, mã ngẫu nhiên hoặc chữ ký không đúng định dạng base64',
          });
        return;
      }

      // Chu ky Ed25519 — bat buoc dung 64 bytes.
      if (signature.length !== 64) {
        if (ack)
          ack({
            ok: false,
            code: 'INVALID_SIGNATURE',
            error: 'Thiếu hoặc sai chữ ký tin nhắn',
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
            error: 'Khóa gửi tin không thuộc về tài khoản này',
          });
        return;
      }

      // Verify senderPubkeyId belongs to this user (chong IDOR).
      const senderHasKey = await cryptoKeyService.hasKey(userId);
      if (!senderHasKey) {
        if (ack) ack({ ok: false, error: 'Người gửi chưa thiết lập khóa mã hóa đầu cuối', code: 'NO_KEY' });
        return;
      }

      // ── Envelope v2: validate + persist wraps ─────────────────────────────
      let wrapsToSave: MessageWrapPayload[] = [];
      if (isV2) {
        const wraps = envelope.wraps ?? [];

        if (!messageKeyService) {
          if (ack)
            ack({
              ok: false,
              code: 'ENCRYPTION_MODE_DISABLED',
              error: 'Gói mã hóa phiên bản 2 chưa được hỗ trợ',
            });
          return;
        }

        if (wraps.length === 0) {
          if (ack)
            ack({
              ok: false,
              code: 'VALIDATION_ERROR',
              error: 'Gói mã hóa phiên bản 2 phải có ít nhất một gói khóa',
            });
          return;
        }

        // Wrap phai nhắm đúng user mà public key thuộc về.
        const invalid = await messageKeyService.findInvalidWrapTargets(wraps);
        if (invalid.length > 0) {
          if (ack)
            ack({
              ok: false,
              code: 'KEY_MISMATCH',
              error: 'Gói khóa không khớp với khóa công khai của người nhận',
            });
          return;
        }

        // Wrap chi duoc gui cho nguoi nhận hop le (2 thanh vien + supervisor
        // escrow). Chan việc client tu them nguoi nhan la.
        const allowed = await messageKeyService.resolveRecipients(threadId, userId);
        const allowedIds = new Set(allowed.expectedUserIds);
        const notAllowed = wraps.filter((w) => !allowedIds.has(w.recipientUserId));
        if (notAllowed.length > 0) {
          if (ack)
            ack({
              ok: false,
              code: 'FORBIDDEN',
              error: 'Có người nhận không được phép nhận gói khóa',
            });
          return;
        }

        wrapsToSave = wraps;
      }

      const message = await chatService.saveEncryptedMessage(
        thread,
        userId,
        { ciphertext, nonce, senderPubkeyId: envelope.senderPubkeyId, signature },
        clientMessageId,
      );

      // Luu wraps kem tin nhan (chi khi envelope v2).
      if (wrapsToSave.length > 0 && messageKeyService) {
        await messageKeyService.saveWraps(message.id, wrapsToSave);
      }

      // Wrap CỦA CHÍNH NGƯỜI GỬI — đính kèm vào message để sender giải mã
      // được lịch sử của chính mình sau khi reload.
      const senderWrap =
        wrapsToSave.length > 0 && messageKeyService
          ? await messageKeyService.getWrapForRecipient(message.id, userId)
          : null;

      emit(`thread:${threadId}`, 'message:new', {
        thread: { id: thread.id, clientAlias: thread.clientAlias, kind: thread.kind },
        message: serializeMessage(message, serializeWrap(senderWrap)),
      });
      if (ack) ack({ ok: true, message: serializeMessage(message, serializeWrap(senderWrap)) });
      return;
    }

    // ── Phase 7: plaintext fallback ─────────────────────────────────────────
    const isLearning = thread.encryptionMode === 'plaintext';
    if (!isLearning && appEnv.CHAT_ENCRYPTION_MODE === 'forced') {
      if (ack)
        ack({
          ok: false,
          error: 'Tin nhắn phải được gửi dưới dạng mã hóa',
          code: 'ENCRYPTION_REQUIRED',
        });
      return;
    }

    // Chinh sach E2E: thread `care` khi CA HAI ben da setup key → phai ma hoa.
    // Quyet dinh nay KHONG phu thuoc `CHAT_ENCRYPTION_MODE`.
    const verdict = isLearning
      ? { allowPlaintext: true, code: undefined, reason: undefined }
      : await resolveSendPolicy(thread, userId, cryptoKeyService);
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
          error: 'Tin nhắn quá dài (tối đa 4000 ký tự)',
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
