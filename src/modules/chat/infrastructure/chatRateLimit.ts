/**
 * Token bucket rate limiting cho socket.io chat.
 *
 * 30 message / 60 giây / user. Mặc định TẮT — chỉ chạy khi admin bật key
 * `chat` (xem `core/http/rateLimitConfig.ts`).
 * In-memory (không Redis) — OK cho single instance.
 *
 * ADR-002 §B.4:
 * - Capacity: 30 tokens.
 * - Refill rate: 0.5 token/s (30/60).
 */
import type { Socket } from 'socket.io';

import { isRateLimitEnabled } from '../../../core/http/rateLimitConfig.js';

import { RedisRateLimitStore } from '../../../core/http/redisRateLimitStore.js';

const sendQuota = new RedisRateLimitStore('chat-send');

export async function assertChatSendQuota(userId: string): Promise<void> {
  if (!isRateLimitEnabled('chat')) return;
  const { totalHits } = await sendQuota.increment(userId);
  if (totalHits > 30) throw new Error('rate_limited');
}

const CAPACITY = 30;
const REFILL_RATE = CAPACITY / 60_000; // tokens per ms

interface Bucket {
  tokens: number;
  lastRefill: number;
}

/** In-memory bucket store. Keyed by userId. */
const buckets = new Map<string, Bucket>();

/** Reset all buckets — dùng khi cần clear (test). */
export function resetAllBuckets(): void {
  buckets.clear();
}

/**
 * Lấy 1 token cho `userId`. Trả `false` khi bucket rỗng.
 * Tạo bucket mới (không mutate bucket cũ) mỗi lần cập nhật.
 */
export function consumeChatToken(userId: string, now: number = Date.now()): boolean {
  const prev = buckets.get(userId) ?? { tokens: CAPACITY, lastRefill: now };
  const refilled = Math.min(CAPACITY, prev.tokens + (now - prev.lastRefill) * REFILL_RATE);

  if (refilled < 1) {
    buckets.set(userId, { tokens: refilled, lastRefill: now });
    return false;
  }
  buckets.set(userId, { tokens: refilled - 1, lastRefill: now });
  return true;
}

/**
 * Token bucket middleware cho socket.io.
 * Gắn vào `io.use()` trong chatSocket.ts.
 */
export function chatRateLimitMiddleware(socket: Socket, next: (err?: Error) => void): void {
  const userId = (socket.data as { userId?: string }).userId;
  if (!userId) {
    next(new Error('No userId on socket'));
    return;
  }

  if (!isRateLimitEnabled('chat')) {
    next();
    return;
  }

  if (!consumeChatToken(userId)) {
    next(new Error('rate_limited'));
    return;
  }
  next();
}
