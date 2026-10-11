/**
 * Token bucket rate limiting cho socket.io chat.
 *
 * 30 message / 60 giay / user.
 * In-memory (khong Redis) — OK cho single instance.
 * Se migrate sang Redis khi horizontal scale.
 *
 * ADR-002 §B.4:
 * - Capacity: 30 tokens.
 * - Refill rate: 0.5 token/s (30/60).
 */
import type { Socket } from 'socket.io';

const CAPACITY = 30;
const REFILL_RATE = CAPACITY / 60_000; // tokens per ms

interface Bucket {
  tokens: number;
  lastRefill: number;
}

/** In-memory bucket store. Keyed by userId. */
const buckets = new Map<string, Bucket>();

/** Reset all buckets — dung khi can clear (test). */
export function resetAllBuckets(): void {
  buckets.clear();
}

/**
 * Token bucket middleware cho socket.io.
 * Gắn vao `socket.use()` trong chatSocket.ts.
 */
export function chatRateLimitMiddleware(
  socket: Socket,
  next: (err?: Error) => void,
): void {
  const userId = (socket.data as { userId?: string }).userId;
  if (!userId) {
    next(new Error('No userId on socket'));
    return;
  }

  const now = Date.now();
  let bucket = buckets.get(userId);

  if (!bucket) {
    bucket = { tokens: CAPACITY, lastRefill: now };
    buckets.set(userId, bucket);
  }

  // Refill tokens
  const elapsed = now - bucket.lastRefill;
  bucket.tokens = Math.min(CAPACITY, bucket.tokens + elapsed * REFILL_RATE);
  bucket.lastRefill = now;

  if (bucket.tokens < 1) {
    next(new Error('rate_limited'));
    return;
  }

  bucket.tokens -= 1;
  next();
}
