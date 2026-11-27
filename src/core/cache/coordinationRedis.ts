import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../logger/logger.js';

let connection: Promise<Redis> | null = null;

export function getCoordinationRedis(): Promise<Redis> {
  if (connection) return connection;
  let endpoint = env.REDIS_COORDINATION_URL;
  if (!endpoint && env.REDIS_COORDINATION_PORT) {
    const url = new URL(env.REDIS_URL);
    url.port = String(env.REDIS_COORDINATION_PORT);
    endpoint = url.toString();
  }
  if (!endpoint) return Promise.reject(new Error('REDIS_COORDINATION_NOT_CONFIGURED'));
  connection = (async () => {
    const redis = new Redis(endpoint, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      commandTimeout: 3000,
      retryStrategy: (attempt) => Math.min(attempt * 200, 5000),
    });
    redis.on('error', () => logger.warn('Coordination Redis connection error'));
    try {
      await redis.connect();
    } catch (error) {
      redis.disconnect();
      throw error;
    }
    return redis;
  })();
  void connection.catch(() => {
    connection = null;
  });
  return connection;
}

export async function closeCoordinationRedis(): Promise<void> {
  const pending = connection;
  connection = null;
  if (!pending) return;
  const redis = await pending.catch(() => null);
  if (!redis) return;
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}
