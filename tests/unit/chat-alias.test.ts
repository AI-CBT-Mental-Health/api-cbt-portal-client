/**
 * Test cho `alias.ts` — sinh alias 4 ký tự deterministic cho chat thread.
 *
 * Quy tắc nghiệp vụ:
 *  1. Cùng seed → cùng alias (deterministic, HMAC-SHA256 với ALIAS_SECRET).
 *  2. Khác seed → khác alias.
 *  3. Alias chỉ gồm ký tự alphabet base32 an toàn (bỏ 0/O/1/I/L).
 *  4. `aliasSeedFor` phân biệt `counselor` vs `supervisor` — tránh sinh
 *     trùng alias khi id của 2 bảng trùng namespace.
 *
 * ALIAS_SECRET được validate ở `config/env.ts` (fail-fast lúc startup),
 * nên ở đây chỉ test hành vi sinh alias.
 */
import { describe, expect, it } from 'vitest';

import { aliasSeedFor, generateAlias } from '../../src/modules/chat/domain/alias.js';

/** Alphabet giống hệt `alias.ts` — bỏ 0/O/1/I/L để dễ đọc. */
const SAFE_ALPHABET = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]+$/;

describe('generateAlias', () => {
  it('trả về đúng 4 ký tự', () => {
    expect(generateAlias('client:c1:counselor:co1')).toHaveLength(4);
  });

  it('deterministic: cùng seed luôn cho cùng alias', () => {
    const seed = aliasSeedFor('client-1', 'counselor-1');
    expect(generateAlias(seed)).toBe(generateAlias(seed));
  });

  it('seed khác nhau cho alias khác nhau', () => {
    expect(generateAlias(aliasSeedFor('client-1', 'counselor-1'))).not.toBe(
      generateAlias(aliasSeedFor('client-2', 'counselor-1')),
    );
  });

  it('chỉ dùng ký tự alphabet an toàn (không 0/O/1/I/L)', () => {
    const alias = generateAlias(aliasSeedFor('client-1', 'counselor-1'));
    expect(alias).toMatch(SAFE_ALPHABET);
  });
});

describe('aliasSeedFor', () => {
  it('tách namespace counselor và supervisor', () => {
    expect(aliasSeedFor('c1', 'x1', 'counselor')).not.toBe(
      aliasSeedFor('c1', 'x1', 'supervisor'),
    );
  });

  it('mặc định là thread chăm sóc (counselor)', () => {
    expect(aliasSeedFor('c1', 'x1')).toBe(aliasSeedFor('c1', 'x1', 'counselor'));
  });
});
