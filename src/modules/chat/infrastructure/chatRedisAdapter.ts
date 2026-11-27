import { createAdapter } from '@socket.io/redis-adapter';
import type { Redis } from 'ioredis';
import type { Server } from 'socket.io';
import { getCoordinationRedis } from '../../../core/cache/coordinationRedis.js';
import { logger } from '../../../core/logger/logger.js';

export interface ChatRedisAdapterHandle {
  enabled: boolean;
  close: () => void;
}

function closeClients(clients: Redis[]): void {
  for (const client of clients) client.disconnect();
}

export async function attachChatRedisAdapter(io: Server): Promise<ChatRedisAdapterHandle> {
  let clients: Redis[] = [];
  try {
    const coordination = await getCoordinationRedis();
    const publisher = coordination.duplicate();
    const subscriber = coordination.duplicate();
    clients = [publisher, subscriber];
    for (const client of clients) {
      client.on('error', () => logger.warn('Chat Redis pub/sub connection error'));
    }
    await Promise.all([publisher.connect(), subscriber.connect()]);
    io.adapter(createAdapter(publisher, subscriber, { key: 'cbt:chat:v1' }));
    let closed = false;
    return {
      enabled: true,
      close: () => {
        if (closed) return;
        closed = true;
        closeClients(clients);
      },
    };
  } catch (err) {
    closeClients(clients);
    logger.warn({ err }, 'Chat Redis adapter unavailable; using local Socket.IO transport');
    return { enabled: false, close: () => undefined };
  }
}
