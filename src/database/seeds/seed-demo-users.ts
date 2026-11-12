/**
 * Bảo đảm 4 tài khoản demo CHUẨN luôn tồn tại và luôn đúng.
 *
 * ## Vì sao có hàm riêng thay vì insert thẳng trong `run-seeds.ts`
 *
 * Một lần seed chạy qua nhiều bước (`run-seeds` → `seedCounselors` →
 * `seedDomain`), mỗi bước đều có thể tự tạo user. Nếu chỉ `INSERT` phần còn
 * thiếu thì user demo do bước sau tạo (`seed-t-001` từ `seedCounselors`) sẽ
 * giữ email dạng `seed-t-001@cbt.vn` và không đăng nhập được bằng
 * `demo.therapist@cbt.vn`.
 *
 * Hàm này chạy TRƯỚC mọi bước seed khác và đồng bộ cả email, tên, role,
 * avatar của 4 account — chạy lại nhiều lần vẫn ra cùng kết quả.
 *
 * ## Mật khẩu được reset mỗi lần chạy
 *
 * `README` coi `npm run seed` / `npm run seed:users` là cách reset mật khẩu
 * demo, nên `password_hash` luôn được ghi lại từ `SEED_DEMO_PASSWORD`. Không
 * so sánh hash để "tránh update" vì bcrypt sinh salt mới mỗi lần → luôn khác.
 *
 * ## Xung đột email
 *
 * `users.email` có UNIQUE. Nếu một user KHÁC id đang giữ email demo (dữ liệu
 * cũ từ bản seed trước), update sẽ fail. Trường hợp đó ném lỗi kèm hướng dẫn
 * thay vì để SQL Server trả message khó hiểu.
 */
import 'dotenv/config';
import { hash } from 'bcryptjs';
import { inArray } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { closeDb, getDbSync, type Db } from '../db.js';
import { users } from '../drizzle/schema.js';
import { DEMO_ACCOUNTS } from './demo-accounts.js';

export interface EnsureDemoUsersResult {
  created: number;
  updated: number;
  unchanged: number;
}

/**
 * Tạo/đồng bộ 4 tài khoản demo.
 *
 * @param db - connection đang dùng (caller quản lý vòng đời pool)
 * @param passwordHash - hash sẵn của `SEED_DEMO_PASSWORD`; truyền vào để
 *   không phải hash lại khi caller đã hash cho các user khác
 */
export async function ensureDemoUsers(
  db: Db,
  passwordHash?: string,
): Promise<EnsureDemoUsersResult> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed in production');
  }

  const hashValue = passwordHash ?? (await hash(env.SEED_DEMO_PASSWORD, env.BCRYPT_ROUNDS));
  const now = new Date().toISOString();
  const ids = DEMO_ACCOUNTS.map((account) => account.id);
  const emails = DEMO_ACCOUNTS.map((account) => account.email);

  const existingRows = await db
    .select({
      id: users.id,
      email: users.email,
      fullName: users.fullName,
      nickname: users.nickname,
      uniqueCode: users.uniqueCode,
      role: users.role,
      status: users.status,
      avatar: users.avatar,
    })
    .from(users)
    .where(inArray(users.id, ids));
  const existingById = new Map(existingRows.map((row) => [row.id, row] as const));

  // Email demo đã bị user khác chiếm → UNIQUE sẽ chặn ở bước update.
  const emailRows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.email, emails));
  const conflicting = emailRows.filter((row) => {
    const owner = DEMO_ACCOUNTS.find((account) => account.email === row.email);
    return owner != null && owner.id !== row.id;
  });
  if (conflicting.length > 0) {
    throw new Error(
      `Email demo đang bị user khác sử dụng (${conflicting
        .map((row) => `${row.id}:${row.email}`)
        .join(', ')}). Chạy "npm run db:reset" để seed lại từ đầu.`,
    );
  }

  let created = 0;
  let updated = 0;
  let unchanged = 0;

  for (const account of DEMO_ACCOUNTS) {
    const current = existingById.get(account.id);

    if (!current) {
      await db.insert(users).values({
        id: account.id,
        email: account.email,
        passwordHash: hashValue,
        fullName: account.fullName,
        nickname: account.nickname,
        uniqueCode: account.uniqueCode,
        role: account.role,
        status: 'active',
        joinedAt: now,
        avatar: account.avatar,
        imagePublicId: null,
        createdAt: now,
        updatedAt: now,
      });
      created += 1;
      continue;
    }

    const drifted =
      current.email !== account.email ||
      current.fullName !== account.fullName ||
      current.nickname !== account.nickname ||
      current.uniqueCode !== account.uniqueCode ||
      current.role !== account.role ||
      current.status !== 'active' ||
      current.avatar !== account.avatar;

    if (drifted) {
      await db
        .update(users)
        .set({
          email: account.email,
          fullName: account.fullName,
          nickname: account.nickname,
          uniqueCode: account.uniqueCode,
          role: account.role,
          status: 'active',
          avatar: account.avatar,
          updatedAt: now,
        })
        .where(inArray(users.id, [account.id]));
      updated += 1;
    } else {
      unchanged += 1;
    }
  }

  // Reset mật khẩu demo: 1 câu UPDATE cho cả 4 account.
  await db
    .update(users)
    .set({ passwordHash: hashValue, updatedAt: now })
    .where(inArray(users.id, ids));

  logger.info({ created, updated, unchanged }, 'Demo accounts ensured');
  return { created, updated, unchanged };
}

// Chạy trực tiếp khi `npm run seed:accounts`.
if (process.argv[1] && process.argv[1].endsWith('seed-demo-users.ts')) {
  try {
    const result = await ensureDemoUsers(getDbSync());
    console.log('\n=== SEED DEMO ACCOUNTS RESULT ===');
    console.log(`  created:   ${result.created}`);
    console.log(`  updated:   ${result.updated}`);
    console.log(`  unchanged: ${result.unchanged}`);
    console.log('\n  4 demo accounts (password: <REDACTED — see .env SEED_DEMO_PASSWORD>):');
    for (const account of DEMO_ACCOUNTS) {
      console.log(`    ${account.role.padEnd(11)} ${account.email}`);
    }
    console.log('');
  } catch (error) {
    console.error('Seed demo accounts failed:', error);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
