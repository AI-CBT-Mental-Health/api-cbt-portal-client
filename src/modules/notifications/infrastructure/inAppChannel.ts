/**
 * @file inAppChannel — In-app notification qua WebSocket broadcast.
 *
 * Pattern: chatSocket da export `io` instance + room helpers. Channel nay
 * emit event toi user room `user:{userId}` voi payload { eventType, data, actionUrl }.
 *
 * Phase 9 luu NotificationLog status='sent' ngay khi emit thanh cong.
 * Khong can doi delivered ack tu client (WebSocket khong co delivery receipt
 * tin cay cho in-app).
 */

import type { Server as SocketIOServer } from 'socket.io';
import { logger } from '../../../core/logger/logger.js';
import type { NotificationContext, NotificationEvent } from '../domain/eventMatrix.js';

let ioRef: SocketIOServer | null = null;

/** Inject io instance tu server.ts sau khi createChatSocket chay. */
export function bindInAppChannel(io: SocketIOServer): void {
  ioRef = io;
  logger.info('In-app notification channel: bound to socket.io');
}

/** Tra ve io (dung trong test). */
export function getIo(): SocketIOServer | null {
  return ioRef;
}

export interface InAppPayload {
  eventType: NotificationEvent;
  data: Record<string, string | number | boolean | null | undefined>;
  actionUrl: string | null;
  createdAt: string;
}

/**
 * Emit in-app notification toi user room. Tra ve true neu socket co the gui.
 * Neu user offline (khong co socket connected) → van coi la "sent" vi
 * BE emit thanh cong, room listeners se nhan khi reconnect (FE side xu ly).
 */
export async function sendInApp(event: NotificationEvent, ctx: NotificationContext): Promise<boolean> {
  if (!ioRef) {
    logger.warn({ event, userId: ctx.userId }, 'In-app channel not bound, skipping');
    return false;
  }

  const room = `user:${ctx.userId}`;
  const payload: InAppPayload = {
    eventType: event,
    data: ctx.data,
    actionUrl: ctx.actionUrl ?? null,
    createdAt: new Date().toISOString(),
  };

  try {
    ioRef.to(room).emit('notification:in_app', payload);
    logger.debug({ event, userId: ctx.userId, room }, 'In-app notification emitted');
    return true;
  } catch (err) {
    logger.error({ err, event, userId: ctx.userId }, 'In-app emit failed');
    return false;
  }
}
