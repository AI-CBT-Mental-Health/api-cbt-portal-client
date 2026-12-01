/**
 * Seed counselor profiles — tạo hồ sơ tham vấn viên từ fixture `counselors.json`.
 *
 * ## Vì sao cần file riêng
 *
 * `run-seeds.ts` cố tình KHÔNG seed bảng `counselor_profiles` (chỉ seed
 * content marketing + 4 demo account). Hệ quả: `counselor_profiles` rỗng →
 * `GET /counselors/match/ranked` trả `counselors: []` → trang
 * `/client/counselors` render rỗng dù client đã làm xong khảo sát.
 *
 * File này bổ sung hồ sơ mà **không** đụng tới content table, nên chạy
 * cùng lúc với `npm run seed` vẫn an toàn.
 *
 * ## Quan hệ 1-1 với `users`
 *
 * `counselor_profiles.user_id` có UNIQUE + FK sang `users.id`. Fixture có
 * `id` kiểu `t-001` (id hồ sơ cũ của FE) nhưng **không** có user tương ứng
 * → phải tạo user `therapist` cho mỗi hồ sơ trước, rồi gắn hồ sơ vào
 * user đó. `id` của hồ sơ giữ nguyên `t-00X` (FE đang deep-link theo id này).
 *
 * ## Idempotent
 *
 * `users.id` và `counselor_profiles.id` đều là PK/UNIQUE → dùng `NOT IN` để
 * lấy phần còn thiếu, insert phần đó. Chạy lại nhiều lần không nhân bản.
 *
 * ## `nextAvailable` — dịch tương đối
 *
 * Fixture ghi ngày tuyệt đối (`2026-10-08`) — sau vài tuần là quá khứ, và
 * `scoreAvailability` chỉ check truthy nên vẫn tính điểm, nhưng UI hiện
 * "lịch trống sắp tới" thì sai. Script này dịch sang **N ngày từ hôm nay**
 * để dữ liệu luôn hợp lý.
 *
 * Lệnh: `npm run seed:counselors`.
 */
import 'dotenv/config';
import { seedUserId } from '../../core/uuidV7.js';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from 'bcryptjs';
import { inArray } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { closeDb, getDbSync, type Db } from '../db.js';
import { counselorProfiles, users } from '../drizzle/schema.js';
import { demoAccountById } from './demo-accounts.js';
import { generateUniqueCode } from '../../modules/identity/domain/uniqueCode.js';
import { encodeJson } from './json.js';
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(HERE, './fixtures/data');

/** Biệt danh suy ra từ tên đầy đủ — bỏ họ, giữ tên + tên đệm. */
function nicknameOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  const nickname = parts.length > 1 ? parts.slice(1).join(' ') : parts[0]!;
  return nickname.slice(0, 100);
}

/**
 * Mã định danh — ưu tiên bộ cặp cố định của account demo, còn lại sinh từ
 * biệt danh (mã unique toàn hệ thống, không chứa PII).
 */
function uniqueCodeOf(userId: string, fullName: string): string {
  return demoAccountById(userId)?.uniqueCode ?? generateUniqueCode(nicknameOf(fullName));
}

/** Shape 1 counselor trong fixture — chỉ khai báo field dùng. */
interface FixtureCounselor {
  id: string;
  fullName: string;
  title: string;
  specialty: string[];
  rating: number;
  totalSessions: number;
  pricePerSession: number;
  experience: number;
  bio: string;
  approach: string;
  /** Fixture ghi chuỗi `"Tiếng Việt, Tiếng Anh"`; cột DB là JSON array. */
  languages: string;
  certifications: string[];
  /** Ngày tuyệt đối trong fixture — sẽ dịch thành ngày tương lai. */
  nextAvailable: string;
  education: Array<{ year: number; degree: string; institution: string }>;
  populationSuitability: string[];
  crisisCompetent: boolean;
  maxSeverity: string;
  treatmentModalities: string[];
  sessionFormats: string[];
  location: string;
  responseTime: string;
}

function readFixtureCounselors(): FixtureCounselor[] {
  const path = resolve(FIXTURES_DIR, 'counselors.json');
  if (!existsSync(path)) {
    throw new Error(`Seed fixture file not found: ${path}`);
  }
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
    counselors: FixtureCounselor[];
  };
  return parsed.counselors;
}

/**
 * `languages` trong fixture là chuỗi `"Tiếng Việt, Tiếng Anh"` nhưng cột DB
 * `languages` được parse bằng `parseCounselorJson` (JSON array) → phải tách
 * thành mảng, nếu không UI hiện 1 phần tử chứa cả chuỗi.
 */
function toLanguageArray(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Dịch `nextAvailable` (ngày tuyệt đối trong fixture) thành ngày tương lai
 * gần nhất — giữ giờ-trong-ngày của fixture, dịch ngày sang hôm nay + offset.
 *
 * Offset tính từ ngày gốc của fixture (2026-10-08) để các counselor vẫn
 * lệch nhau vài ngày như lúc thiết kế, thay vì tất cả cùng 1 ngày.
 */
function toFutureIso(absoluteIso: string, baseFixtureDate: string, today: Date): string {
  const source = new Date(absoluteIso);
  if (Number.isNaN(source.getTime())) {
    return today.toISOString();
  }
  const base = new Date(`${baseFixtureDate}T00:00:00Z`);
  const dayOffset = Math.round((source.getTime() - base.getTime()) / 86_400_000);

  const next = new Date(today);
  next.setDate(next.getDate() + Math.max(dayOffset, 1));
  next.setHours(source.getHours(), source.getMinutes(), 0, 0);
  return next.toISOString();
}

/** Ngày gốc của fixture — mốc để tính offset. */
const FIXTURE_BASE_DATE = '2026-10-08';

export async function seedCounselors(
  db: Db = getDbSync(),
): Promise<{ createdUsers: number; createdProfiles: number; existing: number }> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed in production');
  }

  const fixture = readFixtureCounselors();
  const passwordHash = await hash(env.SEED_DEMO_PASSWORD, env.BCRYPT_ROUNDS);
  const now = new Date().toISOString();

  // ─── 1. Users (therapist) — 1 user cho mỗi counselor ──────────────
  const userIdFor = (profileId: string) => seedUserId(`seed-${profileId}`);

  const wantedUserIds = fixture.map((c) => userIdFor(c.id));
  const existingUserIds = new Set(
    (await db.select({ id: users.id }).from(users).where(inArray(users.id, wantedUserIds))).map(
      (r) => r.id,
    ),
  );

  const missingUsers = fixture.filter((c) => !existingUserIds.has(userIdFor(c.id)));
  if (missingUsers.length > 0) {
    await db.insert(users).values(
      missingUsers.map((c) => ({
        id: userIdFor(c.id),
        // Counselor `t-001` LÀ account demo therapist → dùng email chuẩn để
        // `demo.therapist@cbt.vn` đăng nhập được vào đúng hồ sơ này.
        email: demoAccountById(userIdFor(c.id))?.email ?? `seed-${c.id}@cbt.vn`,
        passwordHash,
        fullName: c.fullName,
        nickname: nicknameOf(c.fullName),
        uniqueCode: uniqueCodeOf(userIdFor(c.id), c.fullName),
        role: 'therapist' as const,
        status: 'active' as const,
        joinedAt: now,
        createdAt: now,
        updatedAt: now,
        avatar: `/api/v1/media/portraits/portrait-counselor-${Number(c.id.replace(/\D/g, '')) || 1}.jpg`,
        imagePublicId: null,
      })),
    );
  }

  // ─── 2. Counselor profiles ─────────────────────────────────────────
  const existingProfileIds = new Set(
    (
      await db
        .select({ id: counselorProfiles.id })
        .from(counselorProfiles)
        .where(
          inArray(
            counselorProfiles.id,
            fixture.map((c) => c.id),
          ),
        )
    ).map((r) => r.id),
  );

  const missingProfiles = fixture.filter((c) => !existingProfileIds.has(c.id));
  const today = new Date();

  if (missingProfiles.length > 0) {
    await db.insert(counselorProfiles).values(
      missingProfiles.map((c) => ({
        id: c.id,
        userId: userIdFor(c.id),
        title: c.title,
        specialty: encodeJson(c.specialty),
        rating: c.rating,
        totalSessions: c.totalSessions,
        pricePerSession: c.pricePerSession,
        experienceYears: c.experience,
        bio: c.bio,
        approach: c.approach,
        languages: encodeJson(toLanguageArray(c.languages)),
        certifications: encodeJson(c.certifications),
        nextAvailableAt: toFutureIso(c.nextAvailable, FIXTURE_BASE_DATE, today),
        education: encodeJson(c.education),
        populationSuitability: encodeJson(c.populationSuitability),
        crisisCompetent: c.crisisCompetent,
        maxSeverity: c.maxSeverity,
        treatmentModalities: encodeJson(c.treatmentModalities),
        sessionFormats: encodeJson(c.sessionFormats),
        location: c.location,
        responseTime: c.responseTime,
        courseCount: 0,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }

  return {
    createdUsers: missingUsers.length,
    createdProfiles: missingProfiles.length,
    existing: existingProfileIds.size,
  };
}

// Chạy trực tiếp khi `npm run seed:counselors`.
if (process.argv[1] && process.argv[1].endsWith('seed-counselors.ts')) {
  try {
    const result = await seedCounselors();
    logger.info(result, 'Seed counselors completed');
    console.log('\n=== SEED COUNSELORS RESULT ===');
    console.log(`  created users:    ${result.createdUsers}`);
    console.log(`  created profiles: ${result.createdProfiles}`);
    console.log(`  existing:         ${result.existing}`);
    console.log('');
  } catch (error) {
    console.error('Seed counselors failed:', error);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
