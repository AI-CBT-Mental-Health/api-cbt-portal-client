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
 * Redact password from Redis/DB URLs before logging.
 * Input:  redis://:uyFIlpu1tc+Fi5HZ9echggEQSeiZwUCw@localhost:6380
 * Output: redis://:***@localhost:6380
 */
function redactPassword(url: string): string {
  return url.replace(/:([^@]+)@/, ':***@');
}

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
    // lazyConnect=true: KHONG tu dong connect khi khoi tao.
    // Phai goi client.connect() roi await den khi ready.
    // Tranh truong hop 'connect' event fire sau khi startup log xong.
    lazyConnect: true,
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

  // Ket noi tuan tu — dam bao 'connect' event fire TRUOC khi server ready.
  client.connect().catch((err: Error) => {
    // Redis down luc startup → log warn nhung van cho phep app chay
    // (Redis best-effort, DB la source of truth).
    logger.warn({ err: err.message }, 'Redis initial connection failed; will retry');
  });

  client.on('error', (err: Error) => {
    // Log warn, khong error — Redis down khong nen canh bao nhu app crash.
    logger.warn({ err: err.message }, 'Redis error');
  });
  client.on('connect', () => {
    logger.info({ url: redactPassword(env.REDIS_URL) }, 'Redis connected');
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

/**
 * Wait until ioredis reaches 'ready' state or timeout.
 *
 * Idempotent + safe to call from bootstrap:
 * - Neu `client` chua duoc khoi tao (chua ai goi getRedis()) → tu goi
 *   getRedis() truoc de tao singleton va trigger lazyConnect(). Dam bao
 *   listener `connect`/`ready` da duoc gan TRUOC khi await, vi ioredis
 *   fire event khi socket ready (co the truoc khi promise resolve).
 * - Neu `client` da ready → resolve ngay (no-op).
 * - Neu connect that bai trong `timeoutMs` → reject (server.ts catch
 *   va log warn, tiep tuc start).
 */
export async function waitUntilRedisConnected(timeoutMs = 10_000): Promise<void> {
  if (!env.REDIS_ENABLED) return;
  if (!client) getRedis(); // Khoi tao singleton + lazyConnect(). Tra client|null.
  if (!client) return;     // REDIS_ENABLED=false (defensive — getRedis() tra null)
  if (client.status === 'ready') return;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client?.off('ready', onReady);
      reject(new Error(`Redis did not connect within ${timeoutMs}ms (status: ${client?.status})`));
    }, timeoutMs);

    const onReady = () => {
      clearTimeout(timer);
      resolve();
    };

    client!.once('ready', onReady);
    client!.once('error', (err: Error) => {
      clearTimeout(timer);
      client?.off('ready', onReady);
      reject(err);
    });
  });
}
