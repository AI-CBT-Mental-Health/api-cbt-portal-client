/**
 * Setup riêng cho **unit test** — chạy sau `env.ts`, trước mọi test file.
 *
 * ## Vì sao cần
 *
 * `tests/setup/env.ts` nạp `.env.development` thật để integration test
 * đăng nhập đúng DB. Nhưng bản thật có `REDIS_ENABLED=true`, còn unit test
 * `cacheService` lại assert hành vi khi Redis **tắt**.
 *
 * `config/env.ts` parse `process.env` bằng Zod **một lần lúc import** rồi
 * cache lại → set `process.env.REDIS_ENABLED` trong `beforeEach` của test file
 * là **vô hiệu** (module đã đọc xong). Đó là lý do `beforeEach` trong
 * `cacheService.test.ts` không ăn hiệu lực và 2 test fail.
 *
 * Cách đúng: gán biến ở đây — file này chạy **trước** khi test file import
 * `src/...` (Vitest chạy `setupFiles` xong mới load test).
 *
 * ## Vì sao để integration test dùng Redis thật
 *
 * `tests/integration/redisCache.test.ts` cần Redis thật để verify cache
 * hit/miss, nên không được ép `REDIS_ENABLED=false` toàn cục — chỉ ép cho
 * unit test.
 */

/** Redis thật chỉ dùng ở integration test. */
process.env.REDIS_ENABLED = 'false';

export {};