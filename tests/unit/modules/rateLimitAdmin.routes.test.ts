/**
 * Admin route `/admin/rate-limit` — unit test schema + response builder thật.
 *
 * Chạy: npx vitest run tests/unit/modules/rateLimitAdmin.routes.test.ts
 */
import { describe, expect, it } from 'vitest';

import {
  buildConfigResponse,
  toggleSchema,
} from '../../../src/modules/admin/presentation/rateLimitAdmin.routes.js';
import { RATE_LIMIT_KEYS } from '../../../src/database/rateLimitKeys.js';

const future = (ms: number): string => new Date(Date.now() + ms).toISOString();

describe('toggleSchema', () => {
  it('chấp nhận bật kèm expiresAt', () => {
    const r = toggleSchema.safeParse({
      key: 'auth',
      enabled: true,
      reason: 'đang bị brute-force',
      expiresAt: future(3_600_000),
    });
    expect(r.success).toBe(true);
  });

  it('chấp nhận tắt không có expiresAt', () => {
    expect(
      toggleSchema.safeParse({ key: 'general', enabled: false, reason: 'hết sự cố' }).success,
    ).toBe(true);
  });

  it('chấp nhận key chat', () => {
    expect(
      toggleSchema.safeParse({ key: 'chat', enabled: true, reason: 'spam chat' }).success,
    ).toBe(true);
  });

  it('reject expiresAt khi đang tắt', () => {
    const r = toggleSchema.safeParse({
      key: 'general',
      enabled: false,
      reason: 'hết sự cố',
      expiresAt: future(3_600_000),
    });
    expect(r.success).toBe(false);
  });

  it('reject expiresAt < 60 giây', () => {
    const r = toggleSchema.safeParse({
      key: 'general',
      enabled: true,
      reason: 'incident now',
      expiresAt: future(10_000),
    });
    expect(r.success).toBe(false);
  });

  it('reject key lạ, reason ngắn/dài, enabled không phải boolean', () => {
    expect(toggleSchema.safeParse({ key: 'x', enabled: true, reason: 'long enough' }).success).toBe(
      false,
    );
    expect(toggleSchema.safeParse({ key: 'auth', enabled: true, reason: 'abc' }).success).toBe(
      false,
    );
    expect(
      toggleSchema.safeParse({ key: 'auth', enabled: true, reason: '     abc  ' }).success,
    ).toBe(false);
    expect(
      toggleSchema.safeParse({ key: 'auth', enabled: true, reason: 'x'.repeat(501) }).success,
    ).toBe(false);
    expect(
      toggleSchema.safeParse({ key: 'auth', enabled: 'true', reason: 'long enough' }).success,
    ).toBe(false);
  });
});

describe('buildConfigResponse', () => {
  it('không có row nào → mọi key TẮT', () => {
    const out = buildConfigResponse(new Map());
    expect(Object.keys(out).sort()).toEqual([...RATE_LIMIT_KEYS].sort());
    for (const k of RATE_LIMIT_KEYS) {
      expect(out[k].isEnabled).toBe(false);
    }
  });

  it('row bật → BẬT, giữ reason/changedBy/expiresAt', () => {
    const expiresAt = future(3_600_000);
    const out = buildConfigResponse(
      new Map([
        [
          'auth',
          {
            settingKey: 'auth',
            isEnabled: true,
            reason: 'brute-force',
            changedBy: 'u-admin-1',
            expiresAt,
            updatedAt: null,
          },
        ],
      ]),
    );
    expect(out.auth).toMatchObject({
      isEnabled: true,
      reason: 'brute-force',
      changedBy: 'u-admin-1',
      expiresAt: new Date(expiresAt).getTime(),
    });
    expect(out.general.isEnabled).toBe(false);
  });

  it('row bật nhưng đã hết hạn → hiển thị TẮT', () => {
    const out = buildConfigResponse(
      new Map([
        [
          'clinical',
          {
            settingKey: 'clinical',
            isEnabled: true,
            reason: 'old',
            changedBy: 'u-admin-1',
            expiresAt: new Date(Date.now() - 1_000).toISOString(),
            updatedAt: null,
          },
        ],
      ]),
    );
    expect(out.clinical.isEnabled).toBe(false);
    expect(out.clinical.expiresAt).toBeNull();
  });
});
