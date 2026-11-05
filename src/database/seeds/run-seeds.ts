/**
 * Seed data — nạp content marketing (homepage) + dữ liệu lâm sàng mẫu + 4
 * tài khoản demo CHUẨN.
 *
 * 4 tài khoản demo (nguồn: `demo-accounts.ts`):
 *  - `demo.client@cbt.vn`     — client, sở hữu hồ sơ/buổi trị liệu/PHQ-9 mẫu
 *  - `demo.therapist@cbt.vn`  — tham vấn viên, phụ trách client demo
 *  - `demo.supervisor@cbt.vn` — giám sát viên, có hàng đợi duyệt + cảnh báo
 *  - `demo.admin@cbt.vn`      — quản trị viên
 *
 * ⚠ YÊU CẦU DB RỖNG — seed KHÔNG tự xoá dữ liệu
 * ----------------------------------------------------
 * Trước đây `runSeeds` gọi `clearAllTables()` ở đầu → chạy `npm run seed`
 * âm thầm XOÁ SẠCH mọi dữ liệu dev đang có. Nay:
 *
 *  1. `npm run seed` chạy `npm run db:clear` TRƯỚC (xem `package.json`),
 *     rồi mới gọi script seed này.
 *  2. Script seed tự kiểm tra lại bằng `assertDatabaseEmpty()` và **TỪ CHỐI
 *     chạy** nếu bảng ứng dụng nào còn dữ liệu (kể cả khi được gọi trực
 *     tiếp qua `tsx`, bỏ qua bước (1)).
 *
 * Bảng được MIỄN trừ khỏi kiểm tra rỗng:
 *  - schema `sys`, `INFORMATION_SCHEMA` — bảng hệ thống MSSQL.
 *  - schema `drizzle` (`__drizzle_migrations`) — ledger lịch sử migration;
 *    xoá nó sẽ khiến `drizzle-kit migrate` chạy lại toàn bộ migration.
 *  KHÔNG có bảng ứng dụng nào khác được miễn trừ: `rate_limit_settings`,
 *  `data_retention_policies`, `notification_preferences`… đều được seed
 *  ghi thêm/giữ nguyên theo logic riêng nên vẫn phải rỗng trước khi seed.
 *
 * Nội dung seed:
 *  - 10 bảng content marketing (homepage + admin CMS): articles, faq,
 *    how_it_works, handouts, partners, testimonials, platform_stats,
 *    crisis_resources, treatment_curricula (kho chung + landing)
 *  - kho câu hỏi độc lập (`question_bank`): các câu hỏi dùng chung không
 *    thuộc quiz nào (`quiz_questions.quiz_id IS NULL`)
 *  - hồ sơ counselors (`seed:counselors`) và toàn bộ domain data
 *    (`seedDomain`): client_profiles, sessions, PHQ-9/GAD-7, chat, alerts,
 *    connection_requests, intake, safety plan, ...
 *
 * Lệnh:
 *  - `npm run seed`           → clear + seed (mặc định)
 *  - `npm run seed:users`     → chỉ 4 account demo (không xoá dữ liệu)
 *  - `npm run seed:accounts`  → đồng bộ 4 account demo, không đụng gì khác
 *  - `npm run db:clear`       → xoá trắng (KHÔNG reseed)
 *  - `npm run db:clean`       → alias của `db:clear`
 *  - `npm run db:reset`       → clear + reseed
 *
 * ⚠ `npm run seed` XOÁ TOÀN BỘ bảng ứng dụng (qua `npm run db:clear`),
 * nên không thể chạy trên DB có dữ liệu thật.
 *
 * ⚠ KHÔNG BAO GIỜ chạy ở production (env.NODE_ENV === 'production' → throw).
 */
import 'dotenv/config';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from 'bcryptjs';
import { isNull, sql } from 'drizzle-orm';
import { getTableName, type Table } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { closeDb, getDbSync, type Db } from '../db.js';
import {
  articles,
  crisisResources,
  curriculumSessions,
  faq,
  handoutDefinitions,
  homeVideos,
  howItWorks,
  partners,
  platformStats,
  quizQuestions,
  testimonials,
  treatmentCurricula,
} from '../drizzle/schema.js';
import { encodeJson } from './json.js';
import { DEMO_ACCOUNTS } from './demo-accounts.js';
import { ensureDemoUsers } from './seed-demo-users.js';
import { seedCounselors } from './seed-counselors.js';
import { seedOperational } from './seed-operational.js';
import { generateAllMedia } from './media-generator.js';
import { assertDatabaseEmpty, buildNotEmptyDbMessage } from '../cli/db-clear.js';
import { runPendingMigrations } from '../cli/migrate.js';
import { seedDomain } from './seed-domain.js';

/* ─── Helpers ───────────────────────────────────────────────────────── */

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(HERE, './fixtures/data');

/** Đọc JSON từ fixtures của BE. Fail-fast nếu thiếu file. */
function readFe<T>(file: string): T {
  const path = resolve(FIXTURES_DIR, `${file}.json`);
  if (!existsSync(path)) {
    throw new Error(`Seed fixture file not found: ${path}`);
  }
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Ép unknown → string an toàn. */
function toText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

/** `?` → undefined để Drizzle tự dùng `default` của cột. */
function optionalInt(value: unknown): number | undefined {
  return value == null ? undefined : Number(value);
}

function mediaFileSize(relativePath: string): number {
  return statSync(resolve(HERE, '../../../storage/media', relativePath)).size;
}

/* ─── 4 demo accounts ───────────────────────────────────────────────── */

/**
 * Bảng content sẽ được xoá trước khi INSERT.
 *
 * Không bảng content nào reference bảng content khác, nhưng vẫn bỏ FK
 * constraint quanh vòng để không phụ thuộc thứ tự (nếu sau này thêm quan
 * hệ mới mà quên cập nhật list này).
 */
const CONTENT_TABLES = [
  articles,
  crisisResources,
  curriculumSessions,
  faq,
  handoutDefinitions,
  homeVideos,
  howItWorks,
  partners,
  platformStats,
  testimonials,
  treatmentCurricula,
] as const;

/* ─── main seed function ────────────────────────────────────────────── */

/**
 * 15 giá trị mà CHECK constraint `CK_qqp_type` của bảng `quiz_questions`
 * cho phép (xem `drizzle/tables/quizzes.ts`).
 */
const QUIZ_QUESTION_TYPES = new Set([
  'wheel',
  'memory',
  'video',
  'audio',
  'likert',
  'hotspot',
  'flashcard',
  'wordbank',
  'ordering',
  'fillblank',
  'matching',
  'truefalse',
  'multi',
  'mcq',
]);

/**
 * Chốt chặn: DB ứng dụng phải RỖNG trước khi seed.
 *
 * Hàm này là statement ĐẦU TIÊN của `runSeeds` (sau guard production).
 * Nó KHÔNG xoá gì — chỉ đọc và throw nếu còn dữ liệu.
 *
 * Tách riêng khỏi `runSeeds` để test được độc lập (không cần mock cả
 * chuỗi seed: media generator, bcrypt, fixtures...).
 *
 * @throws Error với message tiếng Việt nếu DB còn dữ liệu.
 */
export async function assertReadyToSeed(db: Db = getDbSync()): Promise<void> {
  const report = await assertDatabaseEmpty(db);
  if (report.empty) return;

  throw new Error(buildNotEmptyDbMessage(report));
}

export async function runSeeds(db: Db = getDbSync()): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed in production');
  }

  // Schema phải khớp với `drizzle/tables/*` trước khi seed, nếu không mọi
  // `INSERT` sẽ chết với lỗi SQL 207 khi migration còn nằm trên đĩa.
  await runPendingMigrations();

  // Chốt chặn an toàn: seed KHÔNG tự xoá dữ liệu. Nếu DB còn dữ liệu
  // (VD: operator gọi `tsx run-seeds.ts` trực tiếp, bỏ qua `npm run
  // db:clear`) → từ chối chạy thay vì âm thầm xoá.
  await assertReadyToSeed(db);

  const password = env.SEED_DEMO_PASSWORD;
  const passwordHash = await hash(password, env.BCRYPT_ROUNDS);
  await generateAllMedia();
  const counts: Record<string, number> = {};
  const now = new Date().toISOString();

  // ─── 1. Users: 4 tài khoản demo CHUẨN ────────────────────────────
  // `ensureDemoUsers` vừa tạo phần còn thiếu, vừa sửa email/tên/role của
  // user đã tồn tại. Bắt buộc chạy TRƯỚC `seedCounselors`/`seedDomain` —
  // hai bước đó tự insert user `seed-*` với email riêng, nếu chạy trước thì
  // account demo sẽ tồn tại song song và dữ liệu lâm sàng không thuộc về nó.
  const demoSeed = await ensureDemoUsers(db, passwordHash);
  counts.demoAccounts = DEMO_ACCOUNTS.length;
  logger.info(demoSeed, 'Demo accounts synced before domain seed');

  // Counselor profiles are required by matching and the public directory.
  const counselorSeed = await seedCounselors(db);
  counts.counselorProfiles = counselorSeed.createdProfiles;

  // ─── 2. Xoá content tables (không touch user/profile) ────────────
  // Ép session dùng QUOTED_IDENTIFIER ON (xem comment trong db-clear.ts).
  await db.execute(sql`SET QUOTED_IDENTIFIER ON`);

  const tableNames = CONTENT_TABLES.map((t) => `[dbo].[${getTableName(t as Table)}]`);

  for (const fqn of tableNames) {
    await db.execute(sql.raw(`ALTER TABLE ${fqn} NOCHECK CONSTRAINT ALL`));
  }
  for (const fqn of tableNames) {
    await db.execute(sql.raw(`DELETE FROM ${fqn}`));
  }
  for (const fqn of tableNames) {
    await db.execute(sql.raw(`ALTER TABLE ${fqn} WITH CHECK CHECK CONSTRAINT ALL`));
  }
  logger.info({ tables: tableNames.length }, 'Content tables cleared (users + profiles untouched)');

  // ─── 3. Articles (homepage article section + /admin/articles) ─────
  const feArticles = readFe<{ articles: Array<Record<string, unknown> & { id: string }> }>(
    'articles',
  ).articles;
  if (feArticles.length > 0) {
    await db.insert(articles).values(
      feArticles.map((a) => {
        // `ts` là `bigint`. Fixture có thể là epoch number HOẶC chuỗi ISO.
        // Cột chỉ nhận number → chuỗi ISO không phải số thì bỏ (null).
        const rawTs = a.ts == null ? null : Number(a.ts);
        return {
          id: a.id,
          category: toText(a.category) || 'Tổng quat',
          title: toText(a.title),
          excerpt: toText(a.excerpt) || null,
          author: toText(a.author) || null,
          readTime: Number(a.readTime ?? 5),
          ts: rawTs != null && Number.isFinite(rawTs) ? rawTs : null,
          published: a.published !== false,
          image: `/api/v1/media/scenic/scenic-article-${(Number(a.id.replace(/\D/g, '')) || 1) % 15 || 15}-1200x630.jpg`,
          imagePublicId: null,
          body: toText(a.body) || null,
          slug: toText(a.id), // dùng id làm slug
          createdAt: now,
          updatedAt: now,
        };
      }),
    );
  }
  counts.articles = feArticles.length;

  // ─── 4. Courses (homepage Chương trình trị liệu) ─────────────────
  //
  // Phase E: bảng `courses` đã gộp vào `treatment_curricula` với
  // `is_listing = 1` (landing) — admin chỉ quản lý 1 nơi.
  const feCourses = readFe<{ courses: Array<Record<string, unknown> & { id: string }> }>(
    'courses',
  ).courses;
  if (feCourses.length > 0) {
    await db.insert(treatmentCurricula).values(
      feCourses.map((c) => ({
        id: c.id,
        title: toText(c.title),
        subtitle: toText(c.subtitle) || null,
        image: `/api/v1/media/scenic/scenic-course-${(feCourses.indexOf(c) % 10) + 1}-800x600.jpg`,
        imagePublicId: null,
        price: Number(c.price ?? 0),
        priceLabel: toText(c.priceLabel) || null,
        originalPrice: toText(c.originalPrice) || null,
        category: toText(c.category) || null,
        level: toText(c.level) || null,
        summary: toText(c.description) || null,
        // `outcomes` là `simple-json` ở bản TypeORM → cột `ntext`
        outcomes: encodeJson(c.outcomes ?? null),
        durationLabel: toText(c.duration) || null,
        sessionCount: optionalInt(c.sessions) ?? 1,
        certificate: Boolean(c.certificate),
        featured: Boolean(c.featured),
        marketingCounselorId: null, // chưa gán TVV cụ thể
        // Chương trình giảng dạy landing: `scope='global'` + `is_listing=1`.
        scope: 'global',
        isListing: true,
        minSeverity: 'mild',
        maxSeverity: 'severe',
        sessionDurationMin: 50,
        format: 'video',
        targetSpecialty: encodeJson([]),
        populationSuitability: encodeJson([]),
        techniques: encodeJson([]),
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  counts.courses = feCourses.length;

  // ─── 5. FAQ (homepage FAQ + /admin/faq) ──────────────────────────
  const feFaqs = readFe<{ faqs: Array<Record<string, unknown> & { id: string }> }>('faq').faqs;
  if (feFaqs.length > 0) {
    await db.insert(faq).values(
      feFaqs.map((f, index) => ({
        id: toText(f.id),
        question: toText(f.question),
        answer: toText(f.answer),
        // Thứ tự trong file JSON = thứ tự hiển thị ở FE
        position: index,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  counts.faqs = feFaqs.length;

  // ─── 6. How it works (homepage Quy trình section) ────────────────
  const feSteps = readFe<{ steps: Array<Record<string, unknown> & { id: string }> }>(
    'how-it-works',
  ).steps;
  if (feSteps.length > 0) {
    await db.insert(howItWorks).values(
      feSteps.map((s, index) => ({
        id: toText(s.id),
        // position 0-based; BE tự +1 thành "step" khi trả về FE
        position: index,
        title: toText(s.title),
        description: toText(s.description) || null,
        icon: toText(s.icon) || null,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  counts.howItWorks = feSteps.length;

  // ─── 7. Handouts (homepage Thư viện + /admin/library) ─────────────
  const feHandouts = readFe<{
    handouts: Array<Record<string, unknown> & { id: string }>;
  }>('handouts').handouts;
  if (feHandouts.length > 0) {
    await db.insert(handoutDefinitions).values(
      feHandouts.map((h) => ({
        id: toText(h.id),
        title: toText(h.title),
        category: toText(h.category) || 'general',
        duration: toText(h.duration) || null,
        source: toText(h.source) || null,
        description: toText(h.description) || null,
        fields: encodeJson(h.fields ?? null),
        fileUrl: `/api/v1/media/documents/handout-doc-${(feHandouts.indexOf(h) % 20) + 1}.docx`,
        fileName: `handout-doc-${(feHandouts.indexOf(h) % 20) + 1}.docx`,
        fileSize: mediaFileSize(`documents/handout-doc-${(feHandouts.indexOf(h) % 20) + 1}.docx`),
        fileMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        // global template (admin/seed, moi counselor deu thay)
        scope: 'global',
        createdById: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  counts.handouts = feHandouts.length;

  // ─── 8. Partners (homepage Đối tác + /admin/partners) ────────────
  const fePartners = readFe<{
    partners: Array<
      Record<string, unknown> & {
        id: string;
        name: string;
        url?: string | null;
        type?: string;
      }
    >;
  }>('partners').partners;
  const ALLOWED_TYPES = new Set(['government', 'international', 'academic', 'association']);
  if (fePartners.length > 0) {
    await db.insert(partners).values(
      fePartners.map((p) => {
        // Validate URL — chỉ nhận http/https, còn lại null
        let website: string | null = null;
        if (typeof p.url === 'string' && p.url.trim()) {
          try {
            const u = new URL(p.url);
            if (u.protocol === 'http:' || u.protocol === 'https:') {
              website = u.toString();
            }
          } catch {
            website = null;
          }
        }
        return {
          id: toText(p.id),
          name: toText(p.name),
          logo: `/api/v1/media/logos/logo-${(website ? new URL(website).hostname : 'who.int').replace(/[^a-z0-9]/gi, '-')}.png`,
          imagePublicId: null,
          url: website,
          type: typeof p.type === 'string' && ALLOWED_TYPES.has(p.type) ? p.type : 'association',
          createdAt: now,
          updatedAt: now,
        };
      }),
    );
  }
  counts.partners = fePartners.length;

  // ─── 9. Testimonials (homepage Cam nhan + /admin/testimonials) ───
  const feTestimonials = readFe<{
    testimonials: Array<Record<string, unknown> & { id: string }>;
  }>('testimonials').testimonials;
  if (feTestimonials.length > 0) {
    await db.insert(testimonials).values(
      feTestimonials.map((t) => ({
        id: toText(t.id),
        name: toText(t.name),
        role: toText(t.role) || null,
        // JSON dùng field `text`, cột DB tên `content`
        content: toText(t.text) || null,
        rating: Number(t.rating ?? 5),
        avatar: `/api/v1/media/portraits/testimonial-${(feTestimonials.indexOf(t) % 8) + 1}.jpg`,
        imagePublicId: null,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  counts.testimonials = feTestimonials.length;

  // ─── 10. Platform stats (homepage stat strip + /admin/stats) ─────
  const feStats = readFe<{ stats: Array<Record<string, unknown> & { id: string }> }>('stats').stats;
  if (feStats.length > 0) {
    await db.insert(platformStats).values(
      feStats.map((s) => ({
        // Cột `key` unique; JSON dùng `id` — gán cả 2 để BE trả đúng.
        id: `ps-${toText(s.id)}`,
        key: toText(s.id),
        value: Number(s.value ?? 0),
        suffix: toText(s.suffix) || null,
        label: toText(s.label),
        source: toText(s.source) || null,
        icon: null,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  counts.stats = feStats.length;

  // ─── 11. Crisis resources (homepage Hotline + /admin/crisis-resources) ──
  const feHotlines = readFe<{
    hotlines: Array<Record<string, unknown> & { id: string; name: string; phone: string }>;
  }>('crisis-resources').hotlines;
  if (feHotlines.length > 0) {
    await db.insert(crisisResources).values(
      feHotlines.map((h) => ({
        id: toText(h.id),
        name: toText(h.name),
        phone: toText(h.phone),
        availability: toText(h.availability) || null,
        languages: encodeJson(h.languages ?? null),
        region: toText(h.region) || null,
        // CHECK constraint `CK_cr_type` chỉ nhận 6 giá trị này
        type: normalizeCrisisType(h.type),
        description: toText(h.description) || null,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  counts.crisisResources = feHotlines.length;

  // ─── 12. Curriculum templates (kho chung cho bác sĩ clone) ─────────
  //
  // Phase E: template không còn ở bảng riêng — là dòng `treatment_curricula`
  // có `scope='global'` + `is_listing=0`. Sessions nằm ở `curriculum_sessions`.
  const feTemplates = readFe<{
    templates: Array<Record<string, unknown> & { id: string }>;
  }>('curriculum-templates').templates;
  if (feTemplates.length > 0) {
    const templateRows = feTemplates.map((t) => ({
      id: toText(t.id),
      title: toText(t.name),
      shortTitle: toText(t.shortTitle) || null,
      summary: toText(t.description) || null,
      sessionCount: Number(t.sessionCount ?? 1),
      sessionDurationMin: Number(t.sessionDurationMin ?? 50),
      minSeverity: toText(t.minSeverity) || 'mild',
      maxSeverity: toText(t.maxSeverity) || 'severe',
      // 4 cột `simple-json` → `ntext`
      targetSpecialty: encodeJson(t.targetSpecialty ?? null),
      populationSuitability: encodeJson(t.populationSuitability ?? null),
      techniques: encodeJson(t.techniques ?? null),
      source: toText(t.source) || null,
      format: 'video',
      scope: 'global',
      isListing: false,
      price: 0,
      certificate: false,
      featured: false,
      createdAt: now,
      updatedAt: now,
    }));

    await db.insert(treatmentCurricula).values(templateRows);

    // Sessions: fixture có `sessions` là JSON array trong 1 field.
    const sessionRows = feTemplates.flatMap((t) => {
      const raw = t.sessions;
      if (!Array.isArray(raw)) return [];
      const curriculumId = toText(t.id);
      return raw.map((s, index) => {
        const session = (s ?? {}) as Record<string, unknown>;
        const number = Number(session.number ?? index + 1);
        return {
          id: `cs-${curriculumId}-${number}`,
          curriculumId,
          number,
          title: toText(session.title) || `Buổi ${number}`,
          durationMin: optionalInt(session.durationMin) ?? Number(t.sessionDurationMin ?? 50),
          objectives: encodeJson(session.objectives ?? []),
          agenda: encodeJson(session.agenda ?? []),
          createdAt: now,
          updatedAt: now,
        };
      });
    });

    if (sessionRows.length > 0) {
      await db.insert(curriculumSessions).values(sessionRows);
    }
  }
  counts.curriculumTemplates = feTemplates.length;

  // ─── 13. Question bank (kho câu hỏi độc lập, không thuộc quiz nào) ──
  //
  // `question-bank.json` là kho câu hỏi dùng chung cho admin/bác sĩ tự soạn
  // (ví dụ bộ "cognitive distortions"). Những câu này KHÔNG thuộc quiz cụ
  // thể nào → `quiz_id` NULL. Trước đây bước này thiếu nên `quiz_questions`
  // luôn có 0 dòng `quiz_id IS NULL` dù fixture đã có sẵn 29 câu.
  const feQuestionBank = readFe<{
    questions: Array<
      Record<string, unknown> & {
        id: string;
        type: string;
        prompt: string;
        points?: number;
        explanation?: string | null;
        topic?: string | null;
        createdBy?: string | null;
      }
    >;
  }>('question-bank').questions;

  // Fail-fast: `type` bị CHECK constraint `CK_qqp_type` chặn → báo rõ câu
  // nào sai thay vì để SQL báo lỗi chung chung giữa lúc seed.
  const invalidQuestions = feQuestionBank.filter((q) => !QUIZ_QUESTION_TYPES.has(q.type));
  if (invalidQuestions.length > 0) {
    const details = invalidQuestions.map((q) => `${q.id} (type="${q.type}")`).join(', ');
    throw new Error(
      `Invalid question type in fixture "question-bank": ${details}. ` +
        `Allowed values: ${[...QUIZ_QUESTION_TYPES].join(', ')}.`,
    );
  }

  // Idempotent: bỏ qua nếu đã có câu hỏi độc lập trong DB (bảng này không
  // nằm trong CONTENT_TABLES nên không bị xoá ở bước 2).
  const existingBankQuestions = await db
    .select({ id: quizQuestions.id })
    .from(quizQuestions)
    .where(isNull(quizQuestions.quizId));
  let insertedBankQuestions = 0;
  if (existingBankQuestions.length === 0 && feQuestionBank.length > 0) {
    const bankRows = feQuestionBank.map((q) => ({
      id: toText(q.id),
      quizId: null,
      type: toText(q.type),
      prompt: toText(q.prompt),
      points: Number(q.points ?? 1),
      explanation: toText(q.explanation) || null,
      topic: toText(q.topic) || null,
      scope: 'global',
      // Cùng helper JSON với `seed-domain.ts` (`encodeJson`).
      payload: encodeJson(q),
      createdBy: toText(q.createdBy) || 'demo-admin',
      createdAt: now,
      updatedAt: now,
    }));
    await db.insert(quizQuestions).values(bankRows);
    insertedBankQuestions = bankRows.length;
  }
  counts.questionBank = insertedBankQuestions;

  // ─── 14. Full domain data + operational data + local media assets ──
  const domain = await seedDomain(db);
  Object.assign(counts, domain);
  const operational = await seedOperational(db);
  counts.rateLimitSettings = operational.rateLimitSettingsCreated;
  counts.operationalCrisisResources = operational.crisisResourcesCreated;
  const mediaRows = [
    {
      id: 'home-video-1',
      title: 'Giới thiệu chương trình CBT',
      provider: 'upload',
      src: 'http://localhost:3000/api/v1/media/videos/video-intro-1.mp4',
      poster: '/api/v1/media/videos/poster-intro-1.jpg',
      published: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'home-video-2',
      title: 'Thực hành thở chánh niệm',
      provider: 'upload',
      src: 'http://localhost:3000/api/v1/media/videos/video-intro-2.mp4',
      poster: '/api/v1/media/videos/poster-intro-2.jpg',
      published: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'home-video-3',
      title: 'Bắt đầu ghi nhận suy nghĩ',
      provider: 'upload',
      src: 'http://localhost:3000/api/v1/media/videos/video-intro-3.mp4',
      poster: '/api/v1/media/videos/poster-intro-3.jpg',
      published: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  await db.insert(homeVideos).values(mediaRows);

  // ─── Báo cáo tổng kết ─────────────────────────────────────────────
  logger.info({ counts }, 'Seed completed');
  console.log('\n=== SEED RESULT ===');
  for (const [key, value] of Object.entries(counts)) {
    console.log(`  ${key.padEnd(22)} ${value}`);
  }
  console.log(`\n  4 demo accounts (password: <REDACTED — see .env SEED_DEMO_PASSWORD>):`);
  for (const account of DEMO_ACCOUNTS) {
    console.log(`    ${account.role.padEnd(11)} ${account.email}`);
  }
  console.log(
    `\n  Local media: portraits, banners, logos, documents, videos and audio generated in storage/media`,
  );
  console.log(`  Seed ran on an EMPTY database (verified before the first insert)\n`);
}

/** 6 giá trị mà `CK_cr_type` cho phép. */
const CRISIS_TYPES = new Set(['crisis', 'emergency', 'psychological', 'facility', 'text']);

function normalizeCrisisType(value: unknown): string {
  return typeof value === 'string' && CRISIS_TYPES.has(value) ? value : 'crisis';
}

/* ─── Auto-invoke khi chạn trực tiếp `npm run seed` ────────────────── */

const isDirectRun = import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`;
if (isDirectRun) {
  runSeeds()
    .then(() => {
      process.exitCode = 0;
    })
    .catch((error: unknown) => {
      console.error('Seed failed:', error);
      process.exitCode = 1;
    })
    .finally(() => {
      void closeDb();
    });
}
