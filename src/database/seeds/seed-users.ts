/**
 * Seed users only — tạo / đồng bộ 4 tài khoản demo CHUẨN (client, therapist,
 * supervisor, admin) để đăng nhập thủ công mà không cần nạp toàn bộ
 * counselors / clients / sessions / content như `run-seeds.ts`.
 *
 * Tài khoản therapist demo được tạo kèm `counselor_profiles` tối thiểu để
 * trang hồ sơ và luồng matching hoạt động; các account còn lại chỉ có user.
 *
 * ## Vì sao dùng chung `ensureDemoUsers`
 *
 * Trước đây file này khai báo danh sách account riêng (`demo-client`,
 * `demo-therapist`...) khác với `run-seeds.ts`. Hệ quả: seed bằng script này
 * thì đăng nhập được email này, seed bằng script kia lại là email khác, và
 * `client_profiles` của dữ liệu lâm sàng không gắn với account demo.
 *
 * Mục đích sử dụng:
 *  - Smoke test luồng đăng nhập sau khi reset DB (chạy migration, rồi
 *    `npm run seed:users` là có account đăng nhập ngay).
 *  - Môi trường demo / pitch mà chỉ cần vào portal, không cần dữ liệu lâm
 *    sàng mẫu.
 *
 * KHÔNG chạy ở production. Idempotent — chạy lại nhiều lần vẫn an toàn.
 *
 * Lệnh: `npm run seed:users`.
 */
import 'dotenv/config';
import { hash } from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { closeDb, getDbSync, type Db } from '../db.js';
import { counselorProfiles } from '../drizzle/schema.js';
import { DEMO_ACCOUNTS, DEMO_THERAPIST_ID, demoAccountFor } from './demo-accounts.js';
import { ensureDemoUsers } from './seed-demo-users.js';

export async function seedUsers(
  db: Db = getDbSync(),
): Promise<{ created: number; updated: number; existing: number }> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed in production');
  }

  const passwordHash = await hash(env.SEED_DEMO_PASSWORD, env.BCRYPT_ROUNDS);
  const now = new Date().toISOString();

  const demo = await ensureDemoUsers(db, passwordHash);

  // Hồ sơ tham vấn viên tối thiểu cho account demo therapist — thiếu hồ sơ
  // thì trang hồ sơ và `/counselors/match/ranked` không có dữ liệu.
  const [existingProfile] = await db
    .select({ id: counselorProfiles.id })
    .from(counselorProfiles)
    .where(eq(counselorProfiles.userId, DEMO_THERAPIST_ID));

  if (!existingProfile) {
    const therapist = demoAccountFor('therapist');
    await db.insert(counselorProfiles).values({
      id: 'profile-counselor-demo',
      userId: DEMO_THERAPIST_ID,
      title: 'Chuyên gia CBT',
      specialty: JSON.stringify(['CBT']),
      rating: 0,
      totalSessions: 0,
      pricePerSession: 500000,
      experienceYears: 0,
      bio: `${therapist.fullName} — tham vấn viên demo.`,
      approach: 'Liệu pháp nhận thức hành vi (CBT).',
      languages: JSON.stringify(['Tiếng Việt']),
      certifications: JSON.stringify([]),
      education: JSON.stringify([]),
      populationSuitability: JSON.stringify([]),
      crisisCompetent: false,
      maxSeverity: 'moderate',
      treatmentModalities: JSON.stringify(['CBT']),
      sessionFormats: JSON.stringify(['Trực tuyến']),
      location: 'Trực tuyến',
      responseTime: 'Trong 24 giờ',
      courseCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    created: demo.created,
    updated: demo.updated,
    existing: demo.unchanged,
  };
}

// Chạy trực tiếp khi `npm run seed:users`.
if (process.argv[1] && process.argv[1].endsWith('seed-users.ts')) {
  try {
    const result = await seedUsers();
    logger.info(result, 'Seed users completed');
    console.log('\n=== SEED USERS RESULT ===');
    console.log(`  created:  ${result.created}`);
    console.log(`  updated:  ${result.updated}`);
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
