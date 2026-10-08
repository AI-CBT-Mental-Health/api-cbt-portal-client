/**
 * Chat WebSocket gateway — socket.io server setup.
 *
 * ADR-002 §B.4:
 * - JWT auth: lay token tu socket.handshake.auth.token.
 * - Room: moi thread = 1 room "thread:<threadId>".
 * - Events: message:send, message:read, typing:start/stop, thread:join.
 * - Rate limit: token bucket 30 msg/min/user.
 * - Idempotency: clientMessageId UUID.
 */
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io';
import { Server as IOServer } from 'socket.io';
import { verifyAccessToken } from '../../auth/domain/token.js';
import { ChatService } from '../domain/chatService.js';
import { chatRateLimitMiddleware } from './chatRateLimit.js';
import { logger } from '../../../core/logger/logger.js';
import type { ChatMessage } from '../../../database/entities/ChatMessage.js';

export interface ChatSocketDeps {
  httpServer: HttpServer;
  chatService: ChatService;
  corsOrigins: string[];
}

/**
 * Tao va khoi dong socket.io server.
 * Tra IOServer de server.ts co the lay server tham chieu.
 */
export function createChatSocket({ httpServer, chatService, corsOrigins }: ChatSocketDeps): IOServer {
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
  io.use(async (socket: Socket, next: (err?: Error) => void) => {
    try {
      // Token co the o:
      // 1. socket.handshake.auth.token (FE tu extract tu cookie - khong nen)
      // 2. socket.handshake.headers.cookie (httpOnly cookie - browser tu gui qua WS upgrade)
      let token: string | undefined = socket.handshake.auth?.token as string | undefined;

      if (!token) {
        // Try extract tu cookie header
        const cookieHeader = socket.handshake.headers.cookie;
        if (cookieHeader) {
          const match = /(?:^|;\s*)access_token=([^;]+)/.exec(cookieHeader);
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

      socket.data.userId = payload.sub;
      socket.data.role = payload.role;
      socket.data.fullName = payload.fullName;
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
    const userId = socket.data.userId as string;
    const role = socket.data.role as string;

    logger.info({ socketId: socket.id, userId, role }, 'WS client connected');

    // ── Join thread room ────────────────────────────────────────────────────
    socket.on('thread:join', async (data: { threadId: string }, ack?: (res: AckResponse) => void) => {
      try {
        const { threadId } = data;
        const thread = await chatService.assertCanMessage(threadId, userId);
        await socket.join(`thread:${threadId}`);
        logger.debug({ socketId: socket.id, threadId }, 'WS joined thread');

        if (ack) {
          ack({ ok: true, threadId, alias: thread.clientAlias });
        }
      } catch (err) {
        const msg = (err as Error).message;
        logger.warn({ socketId: socket.id, err: msg }, 'WS thread:join failed');
        if (ack) {
          ack({ ok: false, error: msg });
        }
      }
    });

    // ── Send message ────────────────────────────────────────────────────────
    socket.on('message:send', async (data: MessageSendPayload, ack?: (res: AckResponse) => void) => {
      try {
        const { threadId, body, clientMessageId } = data;

        // Validate body
        if (!body || typeof body !== 'string' || body.trim().length === 0) {
          if (ack) ack({ ok: false, error: 'Tin nhan rong' });
          return;
        }
        if (body.length > 4000) {
          if (ack) ack({ ok: false, error: 'Tin nhan qua dai (toi da 4000 ky tu)' });
          return;
        }

        // Idempotency check
        if (clientMessageId) {
          const existing = await chatService.findMessageByClientId(clientMessageId);
          if (existing) {
            logger.debug({ clientMessageId }, 'WS message:send idempotent dup');
            if (ack) ack({ ok: true, message: serializeMessage(existing), deduped: true });
            return;
          }
        }

        const thread = await chatService.assertCanMessage(threadId, userId);
        const message = await chatService.saveMessage(thread, userId, body.trim(), clientMessageId);

        // Broadcast to all in room (including sender)
        io.to(`thread:${threadId}`).emit('message:new', {
          thread: { id: thread.id, clientAlias: thread.clientAlias },
          message: serializeMessage(message),
        });

        if (ack) ack({ ok: true, message: serializeMessage(message) });
      } catch (err) {
        const msg = (err as Error).message;
        logger.error({ socketId: socket.id, err: msg }, 'WS message:send error');
        if (ack) ack({ ok: false, error: msg });
      }
    });

    // ── Mark read ───────────────────────────────────────────────────────────
    socket.on('message:read', async (data: { threadId: string }, ack?: (res: AckResponse) => void) => {
      try {
        const { threadId } = data;
        await chatService.markRead(threadId, userId);
        io.to(`thread:${threadId}`).emit('read:ack', { threadId, readBy: userId });
        if (ack) ack({ ok: true });
      } catch (err) {
        const msg = (err as Error).message;
        logger.warn({ socketId: socket.id, err: msg }, 'WS message:read failed');
        if (ack) ack({ ok: false, error: msg });
      }
    });

    // ── Typing indicator ────────────────────────────────────────────────────
    socket.on('typing:start', ({ threadId }: { threadId: string }) => {
      socket.to(`thread:${threadId}`).emit('typing:start', { threadId, userId });
    });

    socket.on('typing:stop', ({ threadId }: { threadId: string }) => {
      socket.to(`thread:${threadId}`).emit('typing:stop', { threadId, userId });
    });

    // ── Leave thread ────────────────────────────────────────────────────────
    socket.on('thread:leave', ({ threadId }: { threadId: string }) => {
      socket.leave(`thread:${threadId}`);
      logger.debug({ socketId: socket.id, threadId }, 'WS left thread');
    });

    // ── Disconnect ─────────────────────────────────────────────────────────
    socket.on('disconnect', (reason: string) => {
      logger.info({ socketId: socket.id, userId, reason }, 'WS client disconnected');
    });
  });

  return io;
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface MessageSendPayload {
  threadId: string;
  body: string;
  clientMessageId?: string;
}

export interface AckResponse {
  ok: boolean;
  error?: string;
  message?: SerializedMessage;
  deduped?: boolean;
  threadId?: string;
  alias?: string;
}

export interface SerializedMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderRole: 'client' | 'counselor';
  body: string | null;
  clientMessageId: string | null;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Serialize ChatMessage for socket emission. */
export function serializeMessage(msg: ChatMessage): SerializedMessage {
  return {
    id: msg.id,
    threadId: msg.threadId,
    senderId: msg.senderId,
    senderRole: msg.senderRole,
    body: msg.body,
    clientMessageId: msg.clientMessageId,
    readAt: msg.readAt ? msg.readAt.toISOString() : null,
    createdAt: msg.createdAt.toISOString(),
    updatedAt: msg.updatedAt.toISOString(),
  };
}
