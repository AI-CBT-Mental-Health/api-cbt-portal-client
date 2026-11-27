import { randomUUID } from 'node:crypto';
import { getCoordinationRedis } from '../../../core/cache/coordinationRedis.js';

const RESERVE = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local amount = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
if limit > 0 and used + amount > limit then return 0 end
redis.call('INCRBY', KEYS[1], amount)
redis.call('EXPIRE', KEYS[1], 5356800)
redis.call('SET', KEYS[2], amount, 'EX', 5356800)
return 1`;
const SETTLE = `
local reserved = redis.call('GET', KEYS[2])
if not reserved then return 0 end
redis.call('INCRBY', KEYS[1], tonumber(ARGV[1]) - tonumber(reserved))
redis.call('HINCRBY', KEYS[3], 'spent', ARGV[1])
redis.call('HINCRBY', KEYS[3], 'calls', 1)
redis.call('EXPIRE', KEYS[3], 5356800)
redis.call('DEL', KEYS[2])
return 1`;
export interface BudgetReservation {
  amount: number;
  key: string;
  token: string;
}
export async function reserveAiBudget(amount: number, limit: number): Promise<BudgetReservation> {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(limit) || limit < 0)
    throw new Error('Invalid AI budget');
  const redis = await getCoordinationRedis();
  if (!redis || redis.status !== 'ready') throw new Error('AI_COORDINATION_UNAVAILABLE');
  const key = `ai:budget:{${new Date().toISOString().slice(0, 7)}}`;
  const token = `${key}:reservation:${randomUUID()}`;
  const rounded = Math.ceil(amount);
  const accepted = await redis.eval(RESERVE, 2, key, token, rounded, limit);
  if (accepted !== 1) throw new Error('AI_BUDGET_EXCEEDED');
  return { key, token, amount: rounded };
}
export async function settleAiBudget(
  reservation: BudgetReservation,
  actual: number,
): Promise<void> {
  if (!Number.isFinite(actual) || actual < 0) throw new Error('Invalid AI usage');
  const redis = await getCoordinationRedis();
  if (!redis || redis.status !== 'ready') throw new Error('AI_COORDINATION_UNAVAILABLE');
  await redis.eval(
    SETTLE,
    3,
    reservation.key,
    reservation.token,
    `${reservation.key}:usage`,
    Math.ceil(actual),
  );
}
