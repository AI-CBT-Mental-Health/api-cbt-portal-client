import { getCoordinationRedis } from '../../../core/cache/coordinationRedis.js';

export interface PresenceSnapshot {
  online: boolean;
  lastSeenAt: string | null;
}

export const PRESENCE_HEARTBEAT_MS = 30_000;
const SOCKET_TTL_MS = 90_000;
const LAST_SEEN_TTL_MS = 7 * 24 * 60 * 60_000;

const PRESENCE = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if ARGV[1] == 'online' then
  redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[2])
  redis.call('PEXPIRE', KEYS[1], ARGV[3])
  redis.call('SET', KEYS[2], tostring(now), 'PX', ARGV[4])
elseif ARGV[1] == 'offline' then
  if redis.call('ZREM', KEYS[1], ARGV[2]) == 1 then
    redis.call('SET', KEYS[2], tostring(now), 'PX', ARGV[4])
  end
end
return { redis.call('ZCARD', KEYS[1]), redis.call('GET', KEYS[2]) or '' }
`;

async function presence(
  userId: string,
  action: 'read' | 'online' | 'offline',
  socketId = '',
): Promise<PresenceSnapshot> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) throw new Error('INVALID_PRESENCE_ID');
  if (action !== 'read' && !/^[a-zA-Z0-9_-]{1,128}$/.test(socketId)) {
    throw new Error('INVALID_SOCKET_ID');
  }
  const redis = await getCoordinationRedis();
  const result = (await redis.eval(
    PRESENCE,
    2,
    `v1:presence:{${userId}}:sockets`,
    `v1:presence:{${userId}}:last-seen`,
    action,
    socketId,
    String(SOCKET_TTL_MS),
    String(LAST_SEEN_TTL_MS),
  )) as [number, string];
  return {
    online: Number(result[0]) > 0,
    lastSeenAt: result[1] ? new Date(Number(result[1])).toISOString() : null,
  };
}

export async function markOnline(userId: string, socketId: string): Promise<void> {
  await presence(userId, 'online', socketId);
}

export async function markOffline(userId: string, socketId: string): Promise<void> {
  await presence(userId, 'offline', socketId);
}

export function getPresence(userId: string): Promise<PresenceSnapshot> {
  return presence(userId, 'read');
}
