/**
 * Alias generation — deterministic HMAC-SHA256.
 *
 * ADR-002 §3.2 (alias per-conversation):
 * Format: 4 ky tu base32, bo 0/O/1/I/L de de doc.
 * Deterministic: cung seed -> cung alias.
 * Seed format: "client:<clientId>:counselor:<counselorId>".
 *
 * Security: ALIAS_SECRET phai la random 32+ bytes, generate 1 lan,
 * luu vao .env, khong commit vao git.
 */
import { createHmac, randomBytes } from 'node:crypto';

import { env } from '../../../config/env.js';

/** Alphabet: base32 khong nham lan (bo 0/O/1/I/L). 31 ky tu. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Generate alias 4 ky tu tu seed.
 * Su dung HMAC-SHA256 voi ALIAS_SECRET lam key.
 *
 * `ALIAS_SECRET` duoc validate trong `config/env.ts` (fail-fast luc startup),
 * nen khong can check lai o day.
 */
export function generateAlias(seed: string): string {
  const mac = createHmac('sha256', env.ALIAS_SECRET).update(seed).digest();
  // 4 bytes dau -> 4 chars
  return Array.from(mac.slice(0, 4))
    .map((b) => ALPHABET[b % ALPHABET.length])
    .join('');
}

/**
 * Sinh seed cho cap (client, counselor).
 *
 * `counterpartyRole` mặc định `'counselor'` — thread chăm sóc. Thread giám sát
 * dùng `'supervisor'` để seed KHÁC, nếu không cùng 1 client + cùng 1 id
 * (hiếm nhưng có thể xảy ra khi user id trùng namespace giữa 2 bảng) sẽ sinh
 * trùng alias.
 */
export function aliasSeedFor(
  clientId: string,
  counterpartyId: string,
  counterpartyRole: 'counselor' | 'supervisor' = 'counselor',
): string {
  return `client:${clientId}:${counterpartyRole}:${counterpartyId}`;
}

/**
 * Generate random secret cho ALIAS_SECRET.
 * Chay 1 lan: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */
export function generateAliasSecret(): string {
  return randomBytes(32).toString('hex');
}
