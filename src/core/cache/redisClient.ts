/**
 * Redis client — singleton ioredis wrapper.
 *
 * Layer duy nhat goi truc tiep `new Redis(...)`. Moi cache utility khac
 * (cacheService, queries) phai qua `getRedis()` de:
 * - Tap trung retry/reconnect logic.
 * - Dung trong test bang `ioredis-mock` chi can mock 1 cho nay.
 * - Swap sang Sentinel/Cluster (multi-instance) chi sua file nay, khong
 *   phai doi call site.
 *
 * Status machine cua ioredis:
 *   wait -> connecting -> connect -> ready -> close -> end
 *   ready -> reconnecting -> connect -> ready (khi mat ket noi)
 */
import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../logger/logger.js';

let client: Redis | null = null;

/**
 * Tra ve Redis client singleton. Tra null neu REDIS_ENABLED=false (debug).
 *
 * Khong throw neu ket noi that bai — ioredis tu reconnect, cac cache call
 * se fallback ve miss (qua try/catch trong cacheService).
 */
export function getRedis(): Redis | null {
  if (!env.REDIS_ENABLED) return null;
  if (client) return client;

  client = new Redis(env.REDIS_URL, {
    // lazyConnect=false: connect ngay khi khoi tao, khong can ping() truoc.
    lazyConnect: false,
    // enableOfflineQueue=false: khi reconnect, command moi fail ngay thay
    // vi xep hang doi (tranh request treo khi Redis tam down).
    enableOfflineQueue: false,
    maxRetriesPerRequest: 3,
    // Exponential backoff, max 5s giua cac lan retry.
    retryStrategy: (times: number) => Math.min(times * 200, 5_000),
    // Reconnect moi loi TRU `READONLY` (xay ra khi Sentinel failover
    // dang chuyen master). READONLY chi la tam thoi, khong can reconnect.
    reconnectOnError: (err: Error) => err.message.includes('READONLY') === false,
  });

  client.on('error', (err: Error) => {
    // Log warn, khong error — Redis down khong nen canh bao nhu app crash.
    logger.warn({ err: err.message }, 'Redis error');
  });
  client.on('connect', () => {
    logger.info({ url: env.REDIS_URL }, 'Redis connected');
  });
  client.on('reconnecting', (delay: number) => {
    logger.warn({ delay }, 'Redis reconnecting');
  });
  client.on('end', () => {
    logger.warn('Redis connection closed');
  });

  return client;
}

/**
 * Dong ket noi Redis. Goi trong graceful shutdown SAU socket.io close
 * (socket co the dang publish) va TRUOC httpServer close (request dang
 * xu ly can cache hit).
 */
export async function closeRedis(): Promise<void> {
  if (client) {
    try {
      await client.quit();
      logger.info('Redis client closed');
    } catch (err) {
      // Neu quit fail (da closed), bo qua.
      logger.warn({ err: (err as Error).message }, 'Redis close error (ignored)');
    }
    client = null;
  }
}
