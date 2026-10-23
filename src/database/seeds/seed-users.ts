/**
 * Seed users only — tạo / cập nhật 4 tài khoản demo (client, therapist,
 * supervisor, admin) để đăng nhập thủ công mà không cần nạp toàn bộ
 * counselors / clients / sessions / content như `run-seeds.ts`.
 *
 * Mục đích sử dụng:
 *  - Smoke test luồng đăng nhập sau khi reset DB (chạy migration, rồi
 *    `npm run seed:users` là có account đăng nhập ngay).
 *  - Môi trường demo / pitch mà chỉ cần vào portal với 1 client + 1
 *    therapist, không cần dữ liệu lâm sàng mẫu.
 *
 * KHÔNG chạy ở production. Idempotent — chạy lại nhiều lần vẫn an toàn.
 *
 * Lệnh: `npm run seed:users`.
 */
import 'dotenv/config';
import { hash } from 'bcryptjs';
import AppDataSource from '../data-source.js';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { User } from '../entities/index.js';
import type { Role } from '../../config/constants.js';

interface DemoAccount {
  id: string;
  email: string;
  fullName: string;
  role: Role;
}

const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { id: 'demo-client', email: 'demo.client@cbt.vn', fullName: 'Client Demo', role: 'client' },
  {
    id: 'demo-therapist',
    email: 'demo.therapist@cbt.vn',
    fullName: 'Therapist Demo',
    role: 'therapist',
  },
  {
    id: 'demo-supervisor',
    email: 'demo.supervisor@cbt.vn',
    fullName: 'Supervisor Demo',
    role: 'supervisor',
  },
  { id: 'demo-admin', email: 'demo.admin@cbt.vn', fullName: 'Admin Demo', role: 'admin' },
];

export async function seedUsers(): Promise<{ created: number; existing: number }> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed in production');
  }

  const passwordHash = await hash(env.SEED_DEMO_PASSWORD, env.BCRYPT_ROUNDS);
  const userRepo = AppDataSource.getRepository(User);

  let created = 0;
  let existing = 0;

  for (const account of DEMO_ACCOUNTS) {
    const found = await userRepo.findOneBy({ id: account.id });
    if (found) {
      existing += 1;
      continue;
    }
    await userRepo.save(
      userRepo.create({
        id: account.id,
        email: account.email,
        passwordHash,
        fullName: account.fullName,
        role: account.role,
        status: 'active',
        joinedAt: new Date(),
      }),
    );
    created += 1;
  }

  return { created, existing };
}

// Chạy trực tiếp khi `npm run seed:users`.
if (process.argv[1] && process.argv[1].endsWith('seed-users.ts')) {
  AppDataSource.initialize()
    .then(seedUsers)
    .then(async (result) => {
      logger.info(result, 'Seed users completed');
      console.log('\n=== SEED USERS RESULT ===');
      console.log(`  created: ${result.created}`);
      console.log(`  existing: ${result.existing}`);
      console.log(`\n  4 demo accounts (password: <REDACTED — see .env SEED_DEMO_PASSWORD>):`);
      for (const account of DEMO_ACCOUNTS) {
        console.log(`    ${account.role.padEnd(11)} ${account.email}`);
      }
      console.log('');
      await AppDataSource.destroy();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error('Seed users failed:', error);
      await AppDataSource.destroy().catch(() => undefined);
      process.exit(1);
    });
}
