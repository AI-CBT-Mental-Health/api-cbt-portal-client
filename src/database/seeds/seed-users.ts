/**
 * Seed users only — tạo / cập nhật 4 tài khoản demo (client, therapist,
 * supervisor, admin) để đăng nhập thủ công mà không cần nạp toàn bộ
 * counselors / clients / sessions / content như `run-seeds.ts`; tài khoản therapist
 * demo vẫn được tạo counselor profile tối thiểu để trang hồ sơ hoạt động.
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
import { eq, inArray } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { closeDb, getDbSync, type Db } from '../db.js';
import { counselorProfiles, users } from '../drizzle/schema.js';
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

export async function seedUsers(
  db: Db = getDbSync(),
): Promise<{ created: number; existing: number }> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed in production');
  }

  const passwordHash = await hash(env.SEED_DEMO_PASSWORD, env.BCRYPT_ROUNDS);
  const now = new Date().toISOString();

  // Bản TypeORM gọi `findOneBy` từng row (N round-trip). Drizzle gom 1
  // query `IN` rồi insert duy nhất phần còn thiếu.
  const existingIds = new Set(
    (
      await db
        .select({ id: users.id })
        .from(users)
        .where(
          inArray(
            users.id,
            DEMO_ACCOUNTS.map((a) => a.id),
          ),
        )
    ).map((r) => r.id),
  );

  const existing = existingIds.size;
  const missing = DEMO_ACCOUNTS.filter((a) => !existingIds.has(a.id));

  if (missing.length > 0) {
    await db.insert(users).values(
      missing.map((account) => ({
        id: account.id,
        email: account.email,
        passwordHash,
        fullName: account.fullName,
        role: account.role,
        status: 'active',
        joinedAt: now,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }

  const [demoTherapistProfile] = await db
    .select({ id: counselorProfiles.id })
    .from(counselorProfiles)
    .where(eq(counselorProfiles.userId, 'demo-therapist'));

  if (!demoTherapistProfile) {
    await db.insert(counselorProfiles).values({
      id: 'demo-therapist-profile',
      userId: 'demo-therapist',
      title: 'Chuyên gia CBT',
      specialty: JSON.stringify(['CBT']),
      rating: 0,
      totalSessions: 0,
      pricePerSession: 500000,
      experienceYears: 0,
      bio: 'Tham vấn viên demo.',
      approach: 'Liệu pháp nhận thức hành vi (CBT).',
      languages: JSON.stringify(['Tiếng Việt']),
      certifications: JSON.stringify([]),
      education: JSON.stringify([]),
      populationSuitability: JSON.stringify([]),
      crisisCompetent: false,
      treatmentModalities: JSON.stringify(['CBT']),
      sessionFormats: JSON.stringify(['Trực tuyến']),
      location: 'Trực tuyến',
      responseTime: 'Trong 24 giờ',
      courseCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  return { created: missing.length, existing };
}

// Chạy trực tiếp khi `npm run seed:users`.
if (process.argv[1] && process.argv[1].endsWith('seed-users.ts')) {
  try {
    const result = await seedUsers();
    logger.info(result, 'Seed users completed');
    console.log('\n=== SEED USERS RESULT ===');
    console.log(`  created: ${result.created}`);
    console.log(`  existing: ${result.existing}`);
    console.log(`\n  4 demo accounts (password: <REDACTED — see .env SEED_DEMO_PASSWORD>):`);
    for (const account of DEMO_ACCOUNTS) {
      console.log(`    ${account.role.padEnd(11)} ${account.email}`);
    }
    console.log('');
  } catch (error) {
    console.error('Seed users failed:', error);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
