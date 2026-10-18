import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Lấy tên file từ argv: npm run migration:generate -- TenFileMoi
const fileName = process.argv[2];

if (!fileName) {
  console.error('Missing migration name. Usage:');
  console.error('  npm run migration:generate -- NewFileName');
  console.error('Example:');
  console.error('  npm run migration:generate -- AddUserAvatarColumn');
  process.exit(1);
}

// Thư mục migrations/ — tự tạo nếu chưa có (TypeORM cần folder tồn tại)
const migrationsDir = resolve(__dirname, '..', 'migrations');
if (!existsSync(migrationsDir)) {
  mkdirSync(migrationsDir, { recursive: true });
  console.log(`Created directory: ${migrationsDir}`);
}

// File đích: <migrations>/<fileName>.ts (TypeORM tự thêm timestamp phía trước)
const targetPath = resolve(migrationsDir, fileName);

// Đường dẫn tới typeorm CLI đã cài local
const typeormCli = resolve(
  __dirname,
  '..',
  '..',
  '..',
  'node_modules',
  'typeorm',
  'cli.js',
);

// Đường dẫn tới data-source.ts
const dataSourcePath = resolve(__dirname, '..', 'data-source.ts');

console.log(`Generating migration: ${targetPath}`);

const result = spawnSync(
    process.execPath,
    [
      typeormCli,
      'migration:generate',
      targetPath,
      '-d',
      dataSourcePath,
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        // tsx tự resolve .js → .ts cho mọi import phía dưới
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import tsx/esm`.trim(),
      },
    },
);

process.exit(result.status ?? 1);