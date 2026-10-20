/**
 * Core cache layer — barrel export.
 *
 * Dung di:
 *   import { cachedRead, cacheInvalidate, getCacheStats } from '@/core/cache';
 */
export { getRedis, closeRedis, waitUntilRedisConnected } from './redisClient.js';
export {
  cacheGet,
  cacheSet,
  cacheInvalidate,
  cachedRead,
  queryHash,
  getCacheStats,
  startPeriodicLog,
  stopPeriodicLog,
} from './cacheService.js';
export type { CacheReadResult, CacheStats } from './cacheService.js';
