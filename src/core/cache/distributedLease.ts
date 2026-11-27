import { randomUUID } from 'node:crypto';
import { getCoordinationRedis } from './coordinationRedis.js';

const RENEW = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('pexpire', KEYS[1], ARGV[2])
end
return 0
`;
const RELEASE = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
`;

export async function withDistributedLease(
  name: string,
  ttlMs: number,
  work: (assertOwned: () => Promise<void>) => Promise<void>,
): Promise<boolean> {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new Error('INVALID_LEASE_TTL');
  const redis = await getCoordinationRedis();
  const key = `v1:cron:lease:${name}`;
  const token = randomUUID();
  const acquired = await redis.set(key, token, 'PX', ttlMs, 'NX');
  if (acquired !== 'OK') return false;

  const assertOwned = async (): Promise<void> => {
    const owned = await redis.eval(RENEW, 1, key, token, String(ttlMs));
    if (Number(owned) !== 1) throw new Error('CRON_LEASE_LOST');
  };
  let workError: Error | undefined;
  try {
    await work(assertOwned);
  } catch (error) {
    workError = error instanceof Error ? error : new Error('CRON_WORK_FAILED', { cause: error });
  }
  try {
    await redis.eval(RELEASE, 1, key, token);
  } catch (error) {
    if (workError === undefined) throw error;
  }
  if (workError !== undefined) throw workError;
  return true;
}
