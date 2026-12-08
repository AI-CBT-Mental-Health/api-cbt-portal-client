/**
 * Nap bien moi truong cho test TRUOC moi module nao doc `config/env.ts`.
 *
 * `env.ts` goi `loadEnv()` luc import nen phai gan process.env o day —
 * setupFiles cua Vitest chay truoc test file nen du thu tu nay.
 *
 * Secret 32+ ky tu de qua validation, `NODE_ENV=test` de tat check
 * "secret mau" cua production superRefine.
 */
import { config as loadEnv } from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Nạp `.env.development` / `.env` TRƯỚC khi set giá trị mặc định.
 *
 * ## Vì sao thứ tự này quan trọng
 *
 * `dotenv` **không** override biến đã tồn tại trong `process.env`. Nếu ta
 * set `DB_PASSWORD = 'TestP@ssw0rd'` trước, rồi `dotenv` nạp
 * `.env.development` → biến `DB_PASSWORD` đã có nên **giữ nguyên giá trị
 * mặc định** → mọi integration test đều đăng nhập DB sai → `ELOGIN`.
 *
 * Trước đây lỗi này bị che giấu vì `ensureDatabase()` trả `false` khi
 * không kết nối được, và test tự "skip" — nhưng lại **báo pass**, khiến
 * integration test chưa bao giờ thực sự chạy.
 *
 * Thứ tự đúng: (1) nạp file env thật, (2) set default cho biến còn thiếu.
 */
for (const envFile of ['.env.development', '.env']) {
  const envPath = resolve(process.cwd(), envFile);
  if (existsSync(envPath)) {
    loadEnv({ path: envPath });
    break;
  }
}

process.env.NODE_ENV = 'test';
process.env.VILAO_API_KEY = process.env.VILAO_API_KEY ?? 'sk-test-only';
// Default chỉ dùng khi KHÔNG có file env thật (ví dụ CI không mount
// `.env.development`) — lúc đó integration test sẽ skip do không kết nối
// được DB, còn unit test vẫn chạy bình thường.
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
// ALIAS_SECRET: HMAC sinh `clientAlias` 4 ky tu cho chat thread.
// Secret >= 32 ky tu, phai khac cac secret khac.
process.env.ALIAS_SECRET =
  process.env.ALIAS_SECRET ??
  'test-alias-secret-0123456789abcdefghijklmnopqrstuvwxy';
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
/**
 * Redis: mac dinh TAT trong unit test (de khong can connection that).
 *
 * `??` chỉ áp dụng khi biến **chưa** tồn tại. Vì `.env.development` that
 * da nap `REDIS_ENABLED=true` o tren, 2 dong duoi **khong ghi de duoc** →
 * unit test `cacheService` (assert `enabled=false`) se fail khi chay local.
 *
 * Cach da sua: `tests/setup/env.unit.ts` — chay SAU file nay, gan cu the
 * `REDIS_ENABLED='false'`, chi ap dung cho project `unit`.
 * `config/env.ts` parse Zod 1 lan luc import roi cache lai nen PHAI gan o
 * `setupFiles`, khong gan duoc trong `beforeEach` cua test file.
 *
 * Integration project khong dung file ep -> `redisCache.test.ts` van lay
 * gia tri that tu `.env.development` de test cache hit/miss tren Redis that.
 *
 * Hai dong duoi van giu lai lam fallback cho CI khong co file env that.
 */
process.env.REDIS_ENABLED = process.env.REDIS_ENABLED ?? 'false';
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://:testpw@localhost:6380';

export {};
