import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { io as connectSocket } from 'socket.io-client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { reserveAiBudget, settleAiBudget } from '../../src/modules/ai/application/aiBudget.js';
import { RedisRateLimitStore } from '../../src/core/http/redisRateLimitStore.js';
import {
  closeCoordinationRedis,
  getCoordinationRedis,
} from '../../src/core/cache/coordinationRedis.js';
import {
  markOnline,
  markOffline,
  getPresence,
} from '../../src/modules/chat/infrastructure/presenceStore.js';
import { attachChatRedisAdapter } from '../../src/modules/chat/infrastructure/chatRedisAdapter.js';

afterAll(closeCoordinationRedis);

describe('AI Redis plan mechanisms with live coordination Redis', () => {
  it('shares atomic quota across independent stores under concurrent requests', async () => {
    const scope = `integration-${randomUUID()}`;
    const first = new RedisRateLimitStore(scope);
    const second = new RedisRateLimitStore(scope);
    try {
      const counts = await Promise.all(
        Array.from({ length: 40 }, (_, i) => (i % 2 ? first : second).increment('synthetic-actor')),
      );
      expect(counts.map((item) => item.totalHits).sort((a, b) => a - b)).toEqual(
        Array.from({ length: 40 }, (_, i) => i + 1),
      );
      await first.decrement('synthetic-actor');
      expect((await second.increment('synthetic-actor')).totalHits).toBe(40);
    } finally {
      await first.resetKey('synthetic-actor');
    }
  });

  it('reserves budget atomically and settles each reservation only once', async () => {
    const redis = await getCoordinationRedis();
    const clock = vi
      .spyOn(Date.prototype, 'toISOString')
      .mockReturnValue('2097-01-01T00:00:00.000Z');
    const key = 'ai:budget:{2097-01}';
    const reservations: Awaited<ReturnType<typeof reserveAiBudget>>[] = [];
    if (await redis.exists(key)) {
      clock.mockRestore();
      throw new Error('Isolated budget test namespace is occupied');
    }
    try {
      const results = await Promise.allSettled(
        Array.from({ length: 20 }, () => reserveAiBudget(10, 50)),
      );
      for (const result of results)
        if (result.status === 'fulfilled') reservations.push(result.value);
      expect(reservations).toHaveLength(5);
      expect(results.filter((result) => result.status === 'rejected')).toHaveLength(15);
      expect(await redis.get(key)).toBe('50');
      await Promise.all(
        reservations.flatMap((reservation) => [
          settleAiBudget(reservation, 3),
          settleAiBudget(reservation, 3),
        ]),
      );
      expect(await redis.get(key)).toBe('15');
      expect(await redis.hgetall(`${key}:usage`)).toEqual({ spent: '15', calls: '5' });
    } finally {
      clock.mockRestore();
      await redis.del(key, `${key}:usage`, ...reservations.map((reservation) => reservation.token));
    }
  });

  it('preserves presence when one tab closes and expires abandoned sockets', async () => {
    const user = `qa-${randomUUID()}`;
    const redis = await getCoordinationRedis();
    const keys = [`v1:presence:{${user}}:sockets`, `v1:presence:{${user}}:last-seen`];
    try {
      await markOnline(user, 'tab-a');
      await markOnline(user, 'tab-b');
      await markOffline(user, 'tab-a');
      expect((await getPresence(user)).online).toBe(true);
      expect(await redis.pttl(keys[0]!)).toBeGreaterThan(0);
      await redis.zadd(keys[0]!, Date.now() - 1000, 'tab-b');
      expect((await getPresence(user)).online).toBe(false);
      expect((await getPresence(user)).lastSeenAt).not.toBeNull();
    } finally {
      await redis.del(...keys);
    }
  });

  it('broadcasts a room event between two HTTP Socket.IO servers', async () => {
    const httpA = createServer();
    const httpB = createServer();
    const a = new Server(httpA);
    const b = new Server(httpB);
    const handles = await Promise.all([attachChatRedisAdapter(a), attachChatRedisAdapter(b)]);
    let client: ReturnType<typeof connectSocket> | undefined;
    try {
      expect(handles.every((handle) => handle.enabled)).toBe(true);
      await Promise.all([
        new Promise<void>((resolve) => httpA.listen(0, '127.0.0.1', resolve)),
        new Promise<void>((resolve) => httpB.listen(0, '127.0.0.1', resolve)),
      ]);
      const address = httpB.address();
      if (!address || typeof address === 'string') throw new Error('Missing test port');
      const room = `qa-${randomUUID()}`;
      b.on('connection', (socket) => {
        void socket.join(room);
      });
      client = connectSocket(`http://127.0.0.1:${address.port}`, {
        transports: ['websocket'],
        reconnection: false,
      });
      await new Promise<void>((resolve, reject) => {
        client!.once('connect', resolve);
        client!.once('connect_error', reject);
      });
      const received = new Promise<unknown>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Cross-instance event timed out')), 5000);
        client!.once('qa-event', (data) => {
          clearTimeout(timeout);
          resolve(data);
        });
      });
      a.to(room).emit('qa-event', { synthetic: true });
      expect(await received).toEqual({ synthetic: true });
    } finally {
      client?.disconnect();
      await Promise.all([
        new Promise<void>((resolve) => a.close(() => resolve())),
        new Promise<void>((resolve) => b.close(() => resolve())),
      ]);
      handles.forEach((handle) => handle.close());
    }
  });
});
