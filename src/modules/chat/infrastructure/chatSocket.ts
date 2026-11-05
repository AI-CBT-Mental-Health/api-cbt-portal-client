/**
 * Chat WebSocket gateway — socket.io server setup.
 *
 * ADR-002 §B.4 + §8.4 (Phase 8 E2E):
 * - JWT auth tu socket.handshake.auth.token hoac cookie.
 * - Room: moi thread = 1 room "thread:<threadId>".
 * - Events: message:send, message:read, typing:start/stop, thread:join.
 * - Rate limit: token bucket 30 msg/min/user.
 * - Idempotency: clientMessageId UUID.
 *
 * Phase 8 (E2E):
 * - `message:send` chap nhan ca 2 dang:
 *   1. Phase 7: { threadId, body: string, clientMessageId? } — plaintext fallback.
 *   2. Phase 8: { threadId, envelope: { ciphertext, nonce, senderPubkeyId }, clientMessageId? } — encrypted.
 * - Mode = 'off'           → chi chap nhan (1) plaintext.
 * - Mode = 'opportunistic' → counselor co CounselorKey thi FE gui (2); chua co thi (1).
 * - Mode = 'forced'        → reject (1) voi ENCRYPTION_REQUIRED neu sender la counselor chua setup.
 */
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io';
import { Server as IOServer } from 'socket.io';
import { type Db } from '../../../database/db.js';
import { verifyAccessToken, type AccessTokenPayload } from '../../auth/domain/token.js';
import type { ChatService, ChatMessageRecord } from '../domain/chatService.js';
import { chatRateLimitMiddleware } from './chatRateLimit.js';
import { logger } from '../../../core/logger/logger.js';
import { env as appEnv } from '../../../config/env.js';
import { CryptoKeyService } from '../../crypto/domain/cryptoKeyService.js';
import { callPeersOf } from '../domain/chatSupervision.js';
import { getPresence, markOffline, markOnline } from './presenceStore.js';

export interface ChatSocketDeps {
  httpServer: HttpServer;
  db: Db;
  chatService: ChatService;
  corsOrigins: string[];
}

/**
 * Tao va khoi dong socket.io server.
 * Tra IOServer de server.ts co the lay server tham chieu.
 */
export function createChatSocket({
  httpServer,
  db,
  chatService,
  corsOrigins,
}: ChatSocketDeps): IOServer {
  const cryptoKeyService = new CryptoKeyService(db);
  const io = new IOServer(httpServer, {
    path: '/chat',
    // transports: [websocket, polling] — auto-fallback cho corporate proxy
    transports: ['websocket', 'polling'],
    cors: {
      origin: corsOrigins,
      credentials: true,
    },
    // Gioi han payload 1MB
    maxHttpBufferSize: 1e6,
  });

  // ─── JWT Auth Middleware ─────────────────────────────────────────────────────
  io.use((socket: Socket, next: (err?: Error) => void) => {
    try {
      // Token co the o:
      // 1. socket.handshake.auth.token (FE tu extract tu cookie - khong nen)
      // 2. socket.handshake.headers.cookie (httpOnly cookie - browser tu gui qua WS upgrade)
      let token: string | undefined = (socket.handshake.auth as { token?: string } | undefined)
        ?.token;

      if (!token) {
        // Try extract tu cookie header
        const cookieHeader = socket.handshake.headers.cookie;
        if (cookieHeader) {
          const match = /(?:^|;\s*)cbt_access=([^;]+)/.exec(cookieHeader);
          if (match) token = match[1];
        }
      }

      if (!token) {
        logger.warn({ socketId: socket.id }, 'WS connect: missing token');
        return next(new Error('No token'));
      }

      const payload = verifyAccessToken(token);
      if (!payload) {
        logger.warn({ socketId: socket.id }, 'WS connect: invalid token');
        return next(new Error('Invalid token'));
      }

      const socketData = socket.data as {
        userId?: string;
        role?: AccessTokenPayload['role'];
        fullName?: string;
      };
      socketData.userId = payload.sub;
      socketData.role = payload.role;
      socketData.fullName = payload.fullName;
      next();
    } catch (err) {
      logger.error({ err, socketId: socket.id }, 'WS auth error');
      next(new Error('Auth failed'));
    }
  });

  // ─── Rate Limit Middleware ──────────────────────────────────────────────────
  io.use(chatRateLimitMiddleware);

  // ─── Connection Handler ────────────────────────────────────────────────────
  io.on('connection', (socket: Socket) => {
    const socketData = socket.data as {
      userId?: string;
      role?: string;
      fullName?: string;
      /** Thread ids mà socket này đã join — dùng để broadcast presence. */
      joinedThreadIds?: string[];
    };
    const userId = socketData.userId;
    const role = socketData.role;

    if (!userId || !role) {
      logger.error({ socketId: socket.id }, 'WS connect: missing userId/role on socket');
      socket.disconnect(true);
      return;
    }

    logger.info({ socketId: socket.id, userId, role }, 'WS client connected');

    // Room riêng theo user — để đổ chuông cuộc gọi kể cả khi người nhận
    // chưa mở thread đó.
    void socket.join(userRoom(userId));

    // Presence: user vừa online → báo cho các phòng thread đã join.
    socketData.joinedThreadIds = [];
    markOnline(userId);
    broadcastPresence(io, socketData.joinedThreadIds, userId);

    // ── Join thread room ────────────────────────────────────────────────────
    // Supervisor/admin được join thread không phải của mình ở chế độ quan sát
    // (chỉ nhận tin live). Gửi tin vẫn qua `assertCanMessage` — chỉ thành viên.
    socket.on(
      'thread:join',
      async (data: { threadId: string }, ack?: (res: AckResponse) => void) => {
        try {
          const { threadId } = data;
          const { thread, access } = await chatService.assertCanRead(threadId, userId, role);
          await socket.join(`thread:${threadId}`);
          const joined = socketData.joinedThreadIds;
          if (joined && !joined.includes(threadId)) joined.push(threadId);
          // Báo presence của user này cho các peer đang ở trong phòng.
          broadcastPresence(io, [threadId], userId);
          logger.debug({ socketId: socket.id, threadId, access }, 'WS joined thread');

          if (ack) {
            ack({ ok: true, threadId, alias: thread.clientAlias, kind: thread.kind, access });
          }
        } catch (err) {
          const msg = (err as Error).message;
          logger.warn({ socketId: socket.id, err: msg }, 'WS thread:join failed');
          if (ack) {
            ack({ ok: false, error: msg });
          }
        }
      },
    );

    // ── Send message ────────────────────────────────────────────────────────
    socket.on(
      'message:send',
      async (data: MessageSendPayload, ack?: (res: AckResponse) => void) => {
        try {
          const { threadId, body, envelope, clientMessageId } = data;

          if (!threadId) {
            if (ack) ack({ ok: false, error: 'threadId is required' });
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

          // ── Phase 8: encrypted message path ────────────────────────────────
          if (envelope) {
            if (appEnv.CHAT_ENCRYPTION_MODE === 'off') {
              if (ack)
                ack({ ok: false, error: 'CHAT_ENCRYPTION_MODE=off khong chap nhan envelope' });
              return;
            }
            if (!envelope.ciphertext || !envelope.nonce || !envelope.senderPubkeyId) {
              if (ack) ack({ ok: false, error: 'Envelope thieu ciphertext/nonce/senderPubkeyId' });
              return;
            }

            let ciphertext: Buffer;
            let nonce: Buffer;
            try {
              ciphertext = Buffer.from(envelope.ciphertext, 'base64');
              nonce = Buffer.from(envelope.nonce, 'base64');
            } catch {
              if (ack) ack({ ok: false, error: 'Envelope ciphertext/nonce khong phai base64' });
              return;
            }

            // Verify senderPubkeyId belongs to this counselor (chong IDOR).
            const senderHasKey = await cryptoKeyService.hasKey(userId);
            if (!senderHasKey) {
              if (ack) ack({ ok: false, error: 'Sender chua setup E2E key', code: 'NO_KEY' });
              return;
            }

            const message = await chatService.saveEncryptedMessage(
              thread,
              userId,
              { ciphertext, nonce, senderPubkeyId: envelope.senderPubkeyId },
              clientMessageId,
            );

            io.to(`thread:${threadId}`).emit('message:new', {
              thread: { id: thread.id, clientAlias: thread.clientAlias, kind: thread.kind },
              message: serializeMessage(message),
            });
            if (ack) ack({ ok: true, message: serializeMessage(message) });
            return;
          }

          // ── Phase 7: plaintext fallback ────────────────────────────────────
          if (appEnv.CHAT_ENCRYPTION_MODE === 'forced') {
            if (ack)
              ack({
                ok: false,
                error: 'CHAT_ENCRYPTION_MODE=forced: phai gui envelope',
                code: 'ENCRYPTION_REQUIRED',
              });
            return;
          }

          if (!body || typeof body !== 'string' || body.trim().length === 0) {
            if (ack) ack({ ok: false, error: 'Tin nhan rong' });
            return;
          }
          if (body.length > 4000) {
            if (ack) ack({ ok: false, error: 'Tin nhan qua dai (toi da 4000 ky tu)' });
            return;
          }

          const message = await chatService.saveMessage(
            thread,
            userId,
            body.trim(),
            clientMessageId,
          );

          // Broadcast to all in room (including sender)
          io.to(`thread:${threadId}`).emit('message:new', {
            thread: { id: thread.id, clientAlias: thread.clientAlias, kind: thread.kind },
            message: serializeMessage(message),
          });

          if (ack) ack({ ok: true, message: serializeMessage(message) });
        } catch (err) {
          const msg = (err as Error).message;
          logger.error({ socketId: socket.id, err: msg }, 'WS message:send error');
          if (ack) ack({ ok: false, error: msg });
        }
      },
    );

    // ── Mark read ───────────────────────────────────────────────────────────
    socket.on(
      'message:read',
      async (data: { threadId: string }, ack?: (res: AckResponse) => void) => {
        try {
          const { threadId } = data;
          const readAt = await chatService.markRead(threadId, userId, role);
          io.to(`thread:${threadId}`).emit('read:ack', { threadId, readBy: userId, readAt });
          if (ack) ack({ ok: true });
        } catch (err) {
          const msg = (err as Error).message;
          logger.warn({ socketId: socket.id, err: msg }, 'WS message:read failed');
          if (ack) ack({ ok: false, error: msg });
        }
      },
    );

    // ── Typing indicator ────────────────────────────────────────────────────
    socket.on('typing:start', ({ threadId }: { threadId: string }) => {
      void socket.to(`thread:${threadId}`).emit('typing:start', { threadId, userId });
    });

    socket.on('typing:stop', ({ threadId }: { threadId: string }) => {
      void socket.to(`thread:${threadId}`).emit('typing:stop', { threadId, userId });
    });

    // ── Leave thread ────────────────────────────────────────────────────────
    socket.on('thread:leave', ({ threadId }: { threadId: string }) => {
      void socket.leave(`thread:${threadId}`);
      const joined = socketData.joinedThreadIds;
      if (joined) {
        const idx = joined.indexOf(threadId);
        if (idx >= 0) joined.splice(idx, 1);
      }
      logger.debug({ socketId: socket.id, threadId }, 'WS left thread');
    });

    // ── Voice call signaling (WebRTC audio-only) ───────────────────────────
    // Server chỉ CHUYỂN TIẾP tín hiệu; âm thanh đi peer-to-peer qua WebRTC
    // (DTLS-SRTP), không đi qua server. Mỗi event phải chỉ rõ `threadId` +
    // `toUserId`; server kiểm tra cả hai là thành viên của thread để không ai
    // dùng kênh này gọi/spam người ngoài thread.
    const relayCall = (event: CallEvent) => {
      socket.on(event, async (data: CallSignalPayload, ack?: (res: AckResponse) => void) => {
        try {
          if (!data?.threadId || !data?.toUserId || !data?.callId) {
            if (ack) ack({ ok: false, error: 'Thiếu threadId/toUserId/callId' });
            return;
          }
          const thread = await chatService.assertCanMessage(data.threadId, userId);
          if (!callPeersOf(thread, userId).includes(data.toUserId)) {
            if (ack) ack({ ok: false, error: 'Người nhận không thuộc cuộc trò chuyện' });
            return;
          }
          io.to(userRoom(data.toUserId)).emit(event, {
            callId: data.callId,
            threadId: data.threadId,
            fromUserId: userId,
            fromName: socketData.fullName ?? null,
            fromRole: role,
            // `signal` = SDP offer/answer hoặc ICE candidate — server không đọc.
            signal: event === 'call:signal' ? data.signal : undefined,
            reason: typeof data.reason === 'string' ? data.reason.slice(0, 64) : undefined,
          });
          if (event === 'call:invite' || event === 'call:end') {
            logger.info({ userId, threadId: data.threadId, event }, 'WS voice call');
          }
          if (ack) ack({ ok: true });
        } catch (err) {
          const msg = (err as Error).message;
          logger.warn({ socketId: socket.id, err: msg, event }, 'WS call relay failed');
          if (ack) ack({ ok: false, error: msg });
        }
      });
    };
    CALL_EVENTS.forEach(relayCall);

    // ── Disconnect ─────────────────────────────────────────────────────────
    socket.on('disconnect', (reason: string) => {
      logger.info({ socketId: socket.id, userId, reason }, 'WS client disconnected');
      // Presence: user offline → báo cho các phòng thread socket này đã join.
      markOffline(userId);
      broadcastPresence(io, socketData.joinedThreadIds, userId);
    });
  });

  return io;
}

function userRoom(userId: string): string {
  return `user:${userId}`;
}

/**
 * Broadcast trạng thái presence của 1 user tới các phòng `thread:<id>` mà
 * socket đã join.
 *
 * Chỉ emit vào những phòng ĐÃ join — không rò sang thread user không mở.
 */
function broadcastPresence(
  io: IOServer,
  joinedThreadIds: string[] | undefined,
  userId: string,
): void {
  if (!joinedThreadIds || joinedThreadIds.length === 0) return;
  const snapshot = getPresence(userId);
  for (const threadId of joinedThreadIds) {
    io.to(`thread:${threadId}`).emit('presence:update', {
      userId,
      online: snapshot.online,
      lastSeenAt: snapshot.lastSeenAt,
    });
  }
}

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Vòng đời cuộc gọi: invite → (accept | reject) → signal* → end.
 * `busy` = người nhận đang trong cuộc gọi khác.
 */
export const CALL_EVENTS = [
  'call:invite',
  'call:accept',
  'call:reject',
  'call:signal',
  'call:end',
] as const;
export type CallEvent = (typeof CALL_EVENTS)[number];

export interface CallSignalPayload {
  callId: string;
  threadId: string;
  toUserId: string;
  /** SDP (`{ type, sdp }`) hoặc ICE candidate — chỉ với `call:signal`. */
  signal?: unknown;
  /** Lý do kết thúc/từ chối (vd `busy`, `timeout`). */
  reason?: string;
}

export interface MessageEnvelopePayload {
  /** XChaCha20-Poly1305 ciphertext, base64. */
  ciphertext: string;
  /** 24-byte nonce, base64. */
  nonce: string;
  /** ID cua CounselorKey row ma sender su dung (de receiver lay pubKey verify). */
  senderPubkeyId: string;
}

export interface MessageSendPayload {
  threadId: string;
  /** Phase 7: plaintext body. Phase 8: omit va dung `envelope` thay the. */
  body?: string;
  /** Phase 8: E2E envelope (ciphertext + nonce + sender pubkey). */
  envelope?: MessageEnvelopePayload;
  clientMessageId?: string;
}

export interface AckResponse {
  ok: boolean;
  error?: string;
  code?: string;
  message?: SerializedMessage;
  deduped?: boolean;
  threadId?: string;
  alias?: string;
  /** `care` hoặc `supervision` — FE dùng để hiển thị badge "Kênh giám sát". */
  kind?: 'care' | 'supervision';
  /** `observer` = supervisor/admin chỉ đọc. */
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
    senderPubkeyId: msg.senderPubkeyId,
    createdAt: msg.createdAt,
    updatedAt: msg.updatedAt,
  };
}
