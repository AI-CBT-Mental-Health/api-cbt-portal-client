/**
 * db:reset — xoá toàn bộ seed data và reseed từ đầu.
 * Chạy `npm run db:reset` trong terminal.
 *
 * ⚠ Dùng TRONG MÔI TRƯỜNG DEV/TEST. KHÔNG BAO GIỜ chạy trên production.
 *
 * Script này gồm 2 bước:
 *  1. Clear toàn bộ bảng (logic nằm trong `db-clear.ts`, hàm
 *     `clearAllTables()`) — tận dụng lại để tránh duplicate code.
 *  2. Spawn `npm run seed:run` để nạp lại dữ liệu demo.
 *
 * ## Vì sao spawn `seed:run` chứ không phải `seed`
 *
 * `npm run seed` giờ đã tự gọi `npm run db:clear` trước (yêu cầu "seed
 * chỉ chạy khi DB đã rỗng"). Nếu `db:reset` spawn `npm run seed` thì sẽ
 * clear 2 lần — vô hại cho dữ liệu nhưng tốn thời gian và log nhiễu.
 * `seed:run` là script seed thuần (không clear), nên đây là đường sạch.
 *
 * Nếu chỉ muốn clear KHÔNG reseed, dùng `npm run db:clear` (hoặc alias
 * `npm run db:clean`).
 */
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { closeDb, getDbSync } from '../db.js';
import { logger } from '../../core/logger/logger.js';
import { clearAllTables } from './db-clear.js';

async function main(): Promise<void> {
  try {
    await clearAllTables(getDbSync());
  } finally {
    // Đóng pool dù clear có fail hay không — seed script sẽ tự khởi tạo
    // lại connection của riêng nó.
    await closeDb();
  }

  logger.info('Starting reseed...');
  await new Promise<void>((resolve, reject) => {
    const seed = spawn('npm', ['run', 'seed:run'], { stdio: 'inherit', shell: true });
    seed.on('close', (code) => {
      if (code === 0) {
        logger.info('✅ db:reset completed!');
        resolve();
      } else {
        reject(new Error(`seed exited with code ${code}`));
      }
    });
  });
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'db:reset failed');
  process.exit(1);
});
