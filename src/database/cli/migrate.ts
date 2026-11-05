/**
 * db:migrate — áp các migration còn thiếu bằng `drizzle-kit migrate`.
 * Chạy `npm run db:migrate` trong terminal.
 *
 * ## Vì sao spawn thay vì gọi API
 *
 * `drizzle-kit` không expose API migrate ổn định cho dialect `mssql` ở
 * `1.0.0-rc.5`. Spawn đúng CLI mà `migration:run` đang dùng đảm bảo schema
 * và ledger được xử lý y hệt khi chạy tay.
 *
 * ## Vì sao seed cần bước này
 *
 * `runSeeds` đọc schema TypeScript để sinh `INSERT`. Nếu DB thiếu cột mà
 * schema TS đã khai báo, seed chết giữa chừng với lỗi SQL 207
 * (`Invalid column name`). Đó là lỗi đã xảy ra thật khi migration
 * `chat_message_keys` nằm trên đĩa nhưng chưa vào DB.
 *
 * Không in credential: `drizzle-kit` tự đọc `.env.development` qua
 * `drizzle.config.ts`, ta chỉ chuyển tiếp stdout/stderr.
 */
import { spawn } from 'node:child_process';

/**
 * Áp mọi migration còn thiếu.
 *
 * @throws Error nếu `NODE_ENV=production` hoặc `drizzle-kit` trả mã lỗi.
 */
export async function runPendingMigrations(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run migrations in production');
  }

  await new Promise<void>((resolve, reject) => {
    const child = spawn('npx', ['drizzle-kit', 'migrate'], {
      stdio: 'inherit',
      shell: true,
    });

    child.on('error', (error) => {
      reject(new Error(`Không chạy được drizzle-kit: ${error.message}`));
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`drizzle-kit migrate thất bại (exit code ${code})`));
    });
  });
}

// Chỉ tự chạy khi được gọi trực tiếp (`npm run db:migrate`), không chạy khi
// `run-seeds.ts` import hàm này.
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('database/cli/migrate.ts')) {
  runPendingMigrations().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
