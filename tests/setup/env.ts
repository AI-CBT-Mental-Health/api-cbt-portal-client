/**
 * Nap bien moi truong cho test TRUOC moi module nao doc `config/env.ts`.
 *
 * `env.ts` goi `loadEnv()` luc import nen phai gan process.env o day —
 * setupFiles cua Vitest chay truoc test file nen du thu tu nay.
 *
 * Secret 32+ ky tu de qua validation, `NODE_ENV=test` de tat check
 * "secret mau" cua production superRefine.
 */
process.env.NODE_ENV = 'test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD ?? 'TestP@ssw0rd';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ?? 'test-access-secret-0123456789abcdefghijklmnopqrstuvwxyz';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ?? 'test-refresh-secret-0123456789abcdefghijklmnopqrstuvwxyz';
// Khoa HMAC cho CSRF token. Phai khac hai secret tren.
process.env.CSRF_SECRET =
  process.env.CSRF_SECRET ?? 'test-csrf-secret-0123456789abcdefghijklmnopqrstuvwxyz0';
// KEY_SERVER_SECRET: server-side HMAC ky challenge + audit (Phase 8).
// Secret >= 32 ky tu, phai khac cac JWT/CSRF secret.
process.env.KEY_SERVER_SECRET =
  process.env.KEY_SERVER_SECRET ??
  'test-key-server-secret-0123456789abcdefghijklmnopqrstuvwxy';
// Test chay tren HTTP nen cookie khong `Secure` (browser se bo qua cookie
// Secure tren http://). `sameSite=lax` cho phep goi cross-port cung site.
process.env.COOKIE_SECURE = process.env.COOKIE_SECURE ?? 'false';
process.env.COOKIE_SAME_SITE = process.env.COOKIE_SAME_SITE ?? 'lax';
// Hash re nhe de test auth chay nhanh (BCRYPT_ROUNDS toi da 4).
process.env.BCRYPT_ROUNDS = process.env.BCRYPT_ROUNDS ?? '4';
// Rate limit mo rong — integration test bat nhieu request lien tiep.
process.env.RATE_LIMIT_MAX = process.env.RATE_LIMIT_MAX ?? '100000';
process.env.AUTH_RATE_LIMIT_MAX = process.env.AUTH_RATE_LIMIT_MAX ?? '100000';
process.env.CLINICAL_RATE_LIMIT_MAX = process.env.CLINICAL_RATE_LIMIT_MAX ?? '100000';
// Redis: mac dinh TAT trong unit test (de khong can connection that). Integration
// test can bo bang cach set REDIS_ENABLED=true truoc khi goi test.
// `redis://:testpw@...` dat password hop le (schema yeu cau neu localhost).
process.env.REDIS_ENABLED = process.env.REDIS_ENABLED ?? 'false';
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://:testpw@localhost:6380';

export {};
