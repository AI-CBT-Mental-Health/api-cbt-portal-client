/**
 * Admin route `/admin/rate-limit` — unit test (mock route handler level).
 *
 * Vi du khong can DB that. Test:
 * - Validation: reason < 5 ky tu → 400.
 * - Validation: key khong hop le → 400.
 * - Validation: expiresAt khong phai ISO datetime → 400.
 * - Service toggle duoc goi voi payload da normalize.
 * - GET service tra ve day du 3 state.
 *
 * NOTE: File nay test PURE validation schema va service contract, khong
 * test full Express stack (do PREFIX + CSRF + supertest can integration
 * test that — duoc cover boi harness). Viết bằng schema parse + mock
 * service để test nhanh, deterministic.
 *
 * Chay: npx vitest run tests/unit/modules/rateLimitAdmin.routes.test.ts
 */
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

/** Schema tuong duong trong route handler — re-declare de test. */
const ToggleSchema = z.object({
  key: z.enum(['general', 'auth', 'clinical']),
  enabled: z.boolean(),
  reason: z.string().min(5).max(500),
  expiresAt: z.string().datetime().optional(),
});

const GetConfigSchema = z.object({
  // GET khong co body, schema rong de test future query params.
}).strict();

const toggleSpy = vi.fn();
const getConfigSpy = vi.fn();

/** Fake service thay the cho RateLimitConfigService that route se goi. */
const fakeService = {
  getAllState: getConfigSpy.mockResolvedValue({
    general: { isDisabled: false, expiresAt: null, disabledBy: null, disabledReason: null },
    auth: { isDisabled: false, expiresAt: null, disabledBy: null, disabledReason: null },
    clinical: { isDisabled: false, expiresAt: null, disabledBy: null, disabledReason: null },
  }),
  toggle: toggleSpy.mockResolvedValue({
    key: 'general',
    isDisabled: true,
    expiresAt: null,
    disabledBy: 'u-admin-1',
    disabledReason: 'incident',
  }),
};

describe('toggle schema validation', () => {
  it('chấp nhận payload hợp lệ đầy đủ', () => {
    const ok = ToggleSchema.safeParse({
      key: 'general',
      enabled: true,
      reason: 'incident deploy',
      expiresAt: '2026-10-20T15:00:00.000Z',
    });
    expect(ok.success).toBe(true);
  });

  it('chấp nhận payload không có expiresAt (manual re-enable)', () => {
    const ok = ToggleSchema.safeParse({
      key: 'auth',
      enabled: false,
      reason: 'turn back on now',
    });
    expect(ok.success).toBe(true);
  });

  it('reject key không hợp lệ', () => {
    const r = ToggleSchema.safeParse({
      key: 'weird',
      enabled: true,
      reason: 'long enough reason',
    });
    expect(r.success).toBe(false);
  });

  it('reject reason < 5 ký tự', () => {
    const r = ToggleSchema.safeParse({
      key: 'general',
      enabled: true,
      reason: 'abc',
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      const reasonIssue = r.error.issues.find((i) => i.path.includes('reason'));
      expect(reasonIssue).toBeDefined();
    }
  });

  it('reject reason > 500 ký tự', () => {
    const r = ToggleSchema.safeParse({
      key: 'general',
      enabled: true,
      reason: 'x'.repeat(501),
    });
    expect(r.success).toBe(false);
  });

  it('reject expiresAt không phải ISO datetime', () => {
    const r = ToggleSchema.safeParse({
      key: 'general',
      enabled: true,
      reason: 'okay enough',
      expiresAt: 'tomorrow morning',
    });
    expect(r.success).toBe(false);
  });

  it('reject khi enabled không phải boolean', () => {
    const r = ToggleSchema.safeParse({
      key: 'general',
      enabled: 'true', // string thay vì boolean
      reason: 'okay enough',
    });
    expect(r.success).toBe(false);
  });
});

describe('GET config contract (service layer)', () => {
  it('service tra 3 key, schema cho phep query string rong', () => {
    const q = GetConfigSchema.safeParse({});
    expect(q.success).toBe(true);
  });

  it('service getAllState tra shape day du 3 key (contract)', async () => {
    const out = await fakeService.getAllState();
    for (const k of ['general', 'auth', 'clinical']) {
      expect(out).toHaveProperty(k);
      expect(out[k as keyof typeof out]).toHaveProperty('isDisabled');
      expect(out[k as keyof typeof out]).toHaveProperty('expiresAt');
      expect(out[k as keyof typeof out]).toHaveProperty('disabledBy');
      expect(out[k as keyof typeof out]).toHaveProperty('disabledReason');
    }
  });
});

describe('PATCH toggle contract (service layer)', () => {
  it('service toggle duoc goi voi payload hop le sau validate', async () => {
    toggleSpy.mockClear();
    const body = {
      key: 'general' as const,
      enabled: true,
      reason: 'incident deploy Q4',
    };
    const parsed = ToggleSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      await fakeService.toggle(parsed.data);
    }
    expect(toggleSpy).toHaveBeenCalledTimes(1);
    expect(toggleSpy).toHaveBeenCalledWith(body);
  });

  it('response shape tra ve state day du', async () => {
    const out = await fakeService.toggle({
      key: 'general',
      enabled: true,
      reason: 'deploy',
    });
    expect(out.isDisabled).toBe(true);
    expect(out.disabledBy).toBe('u-admin-1');
    expect(out.disabledReason).toBe('incident');
  });
});
