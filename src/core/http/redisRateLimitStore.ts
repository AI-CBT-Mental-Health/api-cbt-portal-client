import { createHash } from 'node:crypto';
import type { Store, Options, IncrementResponse } from 'express-rate-limit';
import { getCoordinationRedis } from '../cache/coordinationRedis.js';

const INCREMENT = `
local hits = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {hits, ttl}`;
const DECREMENT = `
local hits = tonumber(redis.call('GET', KEYS[1]) or '0')
if hits > 0 then return redis.call('DECR', KEYS[1]) end
return 0`;

export class RedisRateLimitStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;
  private windowMs = 60_000;

  constructor(scope: string) {
    this.prefix = `v1:quota:${scope}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private key(identifier: string): string {
    return this.prefix + createHash('sha256').update(identifier).digest('hex');
  }

  private async connection() {
    const redis = await getCoordinationRedis();
    if (!redis || redis.status !== 'ready') throw new Error('RATE_LIMIT_COORDINATION_UNAVAILABLE');
    return redis;
  }

  async increment(identifier: string): Promise<IncrementResponse & { resetTime: Date }> {
    const redis = await this.connection();
    const [totalHits, ttl] = (await redis.eval(
      INCREMENT,
      1,
      this.key(identifier),
      this.windowMs,
    )) as [number, number];
    return { totalHits, resetTime: new Date(Date.now() + ttl) };
  }

  async decrement(identifier: string): Promise<void> {
    const redis = await this.connection();
    await redis.eval(DECREMENT, 1, this.key(identifier));
  }

  async resetKey(identifier: string): Promise<void> {
    const redis = await this.connection();
    await redis.del(this.key(identifier));
  }
}
