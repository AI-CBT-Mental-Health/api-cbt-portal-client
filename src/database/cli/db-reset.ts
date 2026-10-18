/**
 * db:reset — xoá toàn bộ seed data và reseed từ đầu.
 * Chạy `npm run db:reset` trong terminal.
 *
 * ⚠ Dùng TRONG MÔI TRƯỜNG DEV/TEST. KHÔNG BAO GIỜ chạy trên production.
 *
 * Script này gồm 2 bước:
 *  1. Clear toàn bộ bảng (logic nằm trong `db-clear.ts`, hàm
 *     `clearAllTables()`) — tận dụng lại để tránh duplicate code.
 *  2. Spawn `npm run seed` để nạp lại dữ liệu demo.
 *
 * Nếu chỉ muốn clear KHÔNG reseed, dùng `npm run db:clear`.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { spawn } from 'node:child_process';
import AppDataSource from '../data-source.js';
import { logger } from '../../core/logger/logger.js';
import { clearAllTables } from './db-clear.js';

async function main(): Promise<void> {
  try {
    await clearAllTables();
  } finally {
    // Đảm bảo DataSource được đóng dù clear có fail hay không — seed
    // script sẽ tự khởi tạo lại connection của riêng nó.
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
    }
  }

  logger.info('Bắt đầu reseed...');
  await new Promise<void>((resolve, reject) => {
    const seed = spawn('npm', ['run', 'seed'], { stdio: 'inherit', shell: true });
    seed.on('close', (code) => {
      if (code === 0) {
        logger.info('✅ db:reset hoàn tất!');
        resolve();
      } else {
        reject(new Error(`seed exited with code ${code}`));
      }
    });
  });
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'db:reset thất bại');
  process.exit(1);
});
