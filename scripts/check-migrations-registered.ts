/**
 * check-migrations-registered — wrapper CLI cho src/database/cli/verify-migrations.ts.
 *
 * Có thể chạy độc lập (`npm run migration:check`) trong CI/pre-commit HOẶC
 * được gọi tự động bởi `run-migrations.ts` trước khi apply migration.
 *
 * Lý do cần: data-source.ts của TypeORM 1.x KHÔNG auto-discover file trong
 * folder migrations/ — phải import + thêm class vào mảng `migrations: [...]`
 * một cách tường minh. Thiếu 1 bước = migration bị bỏ qua = DB thiếu schema
 * = endpoint 500 (đã từng xảy ra với race_group_id, race_expires_at, race_position).
 */
import { checkMigrationsRegistered } from '../src/database/cli/verify-migrations.js';

const report = checkMigrationsRegistered();

if (report.ok) {
  console.log(
    `OK — ${report.fileCount} migration files, ${report.importedCount} imported, ${report.registeredCount} registered, không có mismatch.`,
  );
} else {
  console.log(`\n${report.problems.length} VẤN ĐỀ:\n`);
  for (const p of report.problems) console.log(`  ${p}\n`);
  console.log('Sửa: import + thêm class vào mảng "migrations: [...]" trong src/database/data-source.ts');
  console.log('Rồi chạy lại: npm run migration:check\n');
  process.exitCode = 1;
}
