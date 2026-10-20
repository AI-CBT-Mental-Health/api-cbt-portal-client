/**
 * Redis client — singleton ioredis wrapper (Promise-based lazy init).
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
 *
 * Singleton semantic (Promise-based): `getRedis()` tra ve CUNG mot
 * Promise. Neu 2 request den gan nhau khi chua init → 2 request cung
 * await CUNG 1 promise → chi tao 1 Redis instance → an toan concurrency.
 */
import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../logger/logger.js';

/** Promise cua Redis singleton (lazy init). `null` = chua init. */
let clientPromise: Promise<Redis | null> | null = null;

/** Redact password from Redis/DB URLs before logging. */
function redactPassword(url: string): string {
  return url.replace(/:([^@]+)@/, ':***@');
}

/**
 * Tra ve Promise<Redis client singleton>. Promise resolve thanh `null`
 * neu `REDIS_ENABLED=false`.
 *
 * Caller nen `await` promise. Lan goi dau tien tao instance (lazy),
 * cac lan sau return CUNG promise → khong tao instance moi.
 */
export function getRedis(): Promise<Redis | null> {
  if (!env.REDIS_ENABLED) return Promise.resolve(null);
  if (clientPromise) return clientPromise;

  // Tao promise sync va luu TRUOC khi async body chay de tranh 2 call
  // dong thoi tao 2 promise khac nhau.
  clientPromise = (async (): Promise<Redis | null> => {
    const c = new Redis(env.REDIS_URL, {
      lazyConnect: true, // phai goi c.connect() de fire 'connect' event
      enableOfflineQueue: false, // khong xep hang lenh khi reconnect
      maxRetriesPerRequest: 3,
      retryStrategy: (times: number) => Math.min(times * 200, 5_000),
      // Reconnect moi loi TRU `READONLY` (Sentinel failover tam thoi).
      reconnectOnError: (err: Error) => {
        if (err.message.includes('READONLY')) {
          logger.info(
            { err: err.message },
            'Redis skip reconnect (READONLY — Sentinel failover in progress)',
          );
          return false;
        }
        return true;
      },
    });

    c.on('error', (err: Error) => {
      logger.warn({ err: err.message }, 'Redis error');
    });
    c.on('connect', () => {
      logger.info({ url: redactPassword(env.REDIS_URL) }, 'Redis connected');
    });
    c.on('reconnecting', (delay: number) => {
      logger.warn({ delay }, 'Redis reconnecting');
    });
    c.on('end', () => {
      logger.warn('Redis connection closed');
    });

    // Cho ready. Khong throw neu fail — tra c de cache call fallback ve
    // miss + ioredis tu retry reconnect trong background.
    try {
      await c.connect();
    } catch (err) {
      logger.warn(
        { err: (err as Error).message },
        'Redis initial connection failed; will retry in background',
      );
    }

    return c;
  })();

  // Neu IIFE throw khong mong muon (bug noi bo), reset de lan sau retry.
  void clientPromise.catch((err) => {
    logger.error({ err }, 'getRedis() IIFE unexpectedly threw; resetting cache');
    clientPromise = null;
  });

  return clientPromise;
}

/**
 * Dong ket noi Redis. Goi trong graceful shutdown SAU socket.io close
 * va TRUOC httpServer close.
 */
export async function closeRedis(): Promise<void> {
  if (clientPromise) {
    try {
      const c = await clientPromise;
      if (c) {
        try {
          await c.quit();
          logger.info('Redis client closed');
        } catch (err) {
          logger.warn({ err: (err as Error).message }, 'Redis close error (ignored)');
        }
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'Redis cleanup: underlying promise rejected');
    }
    clientPromise = null;
  }
}

/**
 * Wait until ioredis reaches 'ready' state or timeout.
 *
 * Idempotent. Neu Redis chua init → tu goi getRedis() truoc.
 * Neu da ready → resolve ngay. Neu timeout → reject (server.ts catch,
 * log warn, tiep tuc start).
 */
export async function waitUntilRedisConnected(timeoutMs = 10_000): Promise<void> {
  if (!env.REDIS_ENABLED) return;

  const c = await getRedis();
  if (!c) return;
  if (c.status === 'ready') return;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      c.off('ready', onReady);
      reject(new Error(`Redis did not connect within ${timeoutMs}ms (status: ${c.status})`));
    }, timeoutMs);

    const onReady = (): void => {
      clearTimeout(timer);
      resolve();
    };

    c.once('ready', onReady);
    c.once('error', (err: Error) => {
      clearTimeout(timer);
      c.off('ready', onReady);
      reject(err);
    });
  });
}

