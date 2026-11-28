import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { getCoordinationRedis } from './coordinationRedis.js';

const RENEW = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;

export interface SingleFlightOptions<T> {
  read: () => Promise<T | undefined>;
  work: (assertOwned: () => Promise<void>) => Promise<T>;
  leaseMs?: number;
  waitMs?: number;
  pollMs?: number;
}

/** Coordinates cacheable work only. It never stores prompts or provider responses in Redis locks. */
export async function distributedSingleFlight<T>(
  resource: string,
  options: SingleFlightOptions<T>,
): Promise<T> {
  const leaseMs = options.leaseMs ?? 15_000;
  const deadline = Date.now() + (options.waitMs ?? 60_000);
  const key = `v1:singleflight:${createHash('sha256').update(resource).digest('hex')}`;
  const token = randomUUID();
  const redis = await getCoordinationRedis();
  for (;;) {
    const cached = await options.read();
    if (cached !== undefined) return cached;
    if (await redis.set(key, token, 'PX', leaseMs, 'NX')) {
      let lost = false;
      let renewal: Promise<void> | undefined;
      const assertOwned = async () => {
        if (lost) throw new Error('AI_SINGLE_FLIGHT_LEASE_LOST');
        try {
          if (Number(await redis.eval(RENEW, 1, key, token, leaseMs)) !== 1) {
            lost = true;
            throw new Error('AI_SINGLE_FLIGHT_LEASE_LOST');
          }
        } catch (error) {
          lost = true;
          throw error;
        }
      };
      const timer = setInterval(
        () => {
          if (renewal) return;
          renewal = assertOwned()
            .catch(() => {
              lost = true;
            })
            .finally(() => {
              renewal = undefined;
            });
        },
        Math.max(10, Math.floor(leaseMs / 3)),
      );
      timer.unref();
      try {
        const current = await options.read();
        if (current !== undefined) return current;
        const result = await options.work(assertOwned);
        await assertOwned();
        return result;
      } finally {
        clearInterval(timer);
        await renewal;
        // Never delete a successor's lease, including after a Redis outage.
        await redis.eval(RELEASE, 1, key, token).catch(() => undefined);
      }
    }
    if (Date.now() >= deadline) throw new Error('AI_SINGLE_FLIGHT_TIMEOUT');
    await delay(Math.min(options.pollMs ?? 100, Math.max(1, deadline - Date.now())));
  }
}
