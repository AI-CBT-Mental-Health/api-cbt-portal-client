import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Config dùng chung cho unit + integration test.
 *
 * Tách 2 `projects` (thay vi 1 `setupFiles`) vì 2 nhóm test cần **môi
 * trường Redis khác nhau**:
 *
 * | Project      | Redis       | Lý do |
 * | ------------ | ----------- | ----- |
 * | `unit`       | `false`     | Không cần Redis thật; test assert hành vi khi cache tắt |
 * | `integration`| `.env thật`  | `redisCache.test.ts` cần Redis thật để verify hit/miss |
 *
 * `config/env.ts` parse `process.env` bằng Zod **một lần lúc import** rồi
 * cache lại → phải set biến ở `setupFiles` (chạy trước import test file),
 * không set được trong `beforeEach`.
 */
const shared = {
  environment: 'node' as const,
  globals: false,
  pool: 'forks' as const,
  maxWorkers: 1,
  testTimeout: 30_000,
  hookTimeout: 60_000,
/**
   * Bắt buộc cho Vitest tự spawn process con với loader `tsx`.
   *
   * Lý do: TypeORM load migration bằng `import()` **native**
   * (`Function("return p => import(p)")()` trong `util/ImportUtils.js`).
   * `import()` native của Node bypass resolver của Vite nên không resolve
   * được `.js` → `.ts` trong `src/`:
   *
   *   Cannot find module '.../src/database/enum-registry.js'
   *
   * Loader `tsx` hook vào `module.register()` của Node nên giữ được khả
   * năng resolve `.js` → `.ts` cho cả `import()` native.
   *
   * KHÔNG dùng `server.deps.inline` thay cho cái này: đã thử
   * `inline: [/typeorm/]` và xác nhận **không có tác dụng**, vì `import()`
   * native luôn bypass resolver của Vite (Vite không chèn được gì vào nó).
   */
  execArgv: ['--import', 'tsx/esm'],
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          ...shared,
          include: ['tests/unit/**/*.test.ts'],
          // Thứ tự: `env.ts` nạp file env thật trước, `env.unit.ts` ghi đè
          // `REDIS_ENABLED=false` sau.
          setupFiles: ['tests/setup/env.ts', 'tests/setup/env.unit.ts'],
        },
        resolve: {
          alias: { '@': r('./src') },
        },
      },
      {
        test: {
          name: 'integration',
          ...shared,
          include: ['tests/integration/**/*.test.ts'],
          setupFiles: ['tests/setup/env.ts'],
        },
        resolve: {
          alias: { '@': r('./src') },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      reporter: ['text', 'html', 'lcov'],
      // Muc tieu 80% tren features/ + core/ (AGENTS.md).
      thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 },
      include: [
        'src/modules/*/domain/**/*.ts',
        'src/core/**/*.ts',
        'src/config/**/*.ts',
      ],
    },
  },
  });
