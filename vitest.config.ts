import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  test: {
    // Domain logic la pure function nen test unit chay nhanh, khong can DB.
    // Integration test (supertest) can MSSQL — xem `tests/integration/`.
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globals: false,
    setupFiles: ['tests/setup/env.ts'],
    // Test integration dung chung MSSQL nen chay serial de tranh race.
    // Vitest 4+: `poolOptions.forks.singleFork` -> top-level `maxWorkers: 1`.
    pool: 'forks',
    maxWorkers: 1,
    testTimeout: 30_000,
    hookTimeout: 60_000,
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
  resolve: {
    alias: { '@': r('./src') },
  },
});
