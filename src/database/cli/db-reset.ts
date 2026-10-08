/**
 * db:reset — xoá toàn bộ seed data và reseed từ đầu.
 * Chạy `npm run db:reset` trong terminal.
 *
 * ⚠ Dùng TRONG MÔI TRƯỜNG DEV/TEST. KHÔNG BAO GIỜ chạy trên production.
 */
import 'dotenv/config';
import 'reflect-metadata';
import { spawn } from 'node:child_process';
import { AppDataSource } from '../data-source.js';
import { logger } from '../../core/logger/logger.js';

async function main(): Promise<void> {
  const dataSource = await AppDataSource.initialize();

  logger.info('Xoá toàn bộ seed data...');

  // Tắt FK check → xoá tất cả data → bật lại.
  await dataSource.query('EXEC sp_MSforeachtable \'ALTER TABLE ? WITH CHECK CHECK CONSTRAINT all\'');
  await dataSource.query('EXEC sp_MSforeachtable \'ALTER TABLE ? NOCHECK CONSTRAINT all\'');
  await dataSource.query('EXEC sp_MSforeachtable \'DELETE FROM ?\'');
  await dataSource.query('EXEC sp_MSforeachtable \'ALTER TABLE ? WITH CHECK CHECK CONSTRAINT all\'');

  logger.info('Đã xoá seed data.');
  await dataSource.destroy();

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
