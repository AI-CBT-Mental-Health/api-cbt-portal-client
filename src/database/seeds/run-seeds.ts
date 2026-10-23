/**
 * Seed data — CHỈ nạp data hiển thị trên trang chủ (homepage) + 4 tài khoản demo.
 *
 * Phạm vi (rút gọn so với bản gốc 1090 dòng):
 *  - 4 demo accounts: 1 admin, 1 counselor, 2 client
 *  - 10 bảng content marketing (homepage + admin CMS): articles, faq,
 *    how_it_works, handouts, partners, testimonials, platform_stats,
 *    crisis_resources, courses, curriculum_templates
 *  - KHÔNG seed: counselors, clients, sessions, alerts, exercises,
 *    mood_logs, quiz_assignments, recurring_rules, enrollments, ...
 *  - Tất cả cột image / avatar / logo = null (text-only theo yêu cầu).
 *
 * Lệnh:
 *  - `npm run seed`           → TRUNCATE content + upsert (mặc định)
 *  - `npm run seed:users`     → chỉ tạo 4 users (an toàn tuyệt đối)
 *  - `npm run db:clear`       → xoá trắng (KHÔNG reseed)
 *  - `npm run db:reset`       → clear + reseed
 *
 * Idempotent: chạy nhiều lần an toàn (TRUNCATE rồi INSERT).
 *
 * LƯU Ý AN TOÀN: chỉ TRUNCATE các bảng content, KHÔNG động tới:
 *  - users (giữ user thật + demo accounts)
 *  - *_profiles (giữ client_profiles / counselor_profiles nếu user tạo tay)
 *  - audit_logs (giữ lịch sử hành vi)
 *  - clinical data (exercises, mood_logs, phq9_*, gad7_*, ...)
 *
 * ⚠ KHÔNG BAO GIỜ chạy ở production (env.NODE_ENV === 'production' → throw).
 */
import 'dotenv/config';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from 'bcryptjs';
import AppDataSource from '../data-source.js';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import {
  Article,
  Course,
  CrisisResource,
  CurriculumTemplate,
  Faq,
  HandoutDefinition,
  HowItWorksStep,
  Partner,
  PlatformStat,
  Testimonial,
  User,
} from '../entities/index.js';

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

/* ─── 4 demo accounts ───────────────────────────────────────────────── */

/**
 * 4 tài khoản demo để đăng nhập thủ công.
 * - demo-admin: quản trị viên hệ thống
 * - demo-counselor: 1 tham vấn viên
 * - demo-client-1, demo-client-2: 2 client khác nhau
 * Tất cả dùng chung `SEED_DEMO_PASSWORD` (mặc định `123456`).
 */
const DEMO_ACCOUNTS = [
  { id: 'demo-admin',     email: 'demo.admin@cbt.vn',     fullName: 'Admin Demo',     role: 'admin' },
  { id: 'demo-counselor', email: 'demo.counselor@cbt.vn', fullName: 'Counselor Demo', role: 'therapist' },
  { id: 'demo-client-1',  email: 'demo.client1@cbt.vn',   fullName: 'Client Demo 1',  role: 'client' },
  { id: 'demo-client-2',  email: 'demo.client2@cbt.vn',   fullName: 'Client Demo 2',  role: 'client' },
] as const;

/** Bảng content sẽ được TRUNCATE trước khi INSERT. Thứ tự theo FK dependency. */
const CONTENT_TABLES_TRUNCATE_ORDER = [
  // Không có bảng content nào reference tới bảng content khác, nhưng giữ
  // thứ tự alphabet để dễ đọc. Có thể mở rộng sau.
  'articles',
  'courses',
  'crisis_resources',
  'curriculum_templates',
  'faq',
  'handout_definitions',
  'how_it_works',
  'partners',
  'platform_stats',
  'testimonials',
] as const;

/* ─── main seed function ────────────────────────────────────────────── */

export async function runSeeds(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run seed in production');
  }

  const password = env.SEED_DEMO_PASSWORD;
  const passwordHash = await hash(password, env.BCRYPT_ROUNDS);
  const counts: Record<string, number> = {};

  // ─── 1. Users: tạo 4 demo accounts (idempotent) ──────────────────
  const userRepo = AppDataSource.getRepository(User);
  for (const account of DEMO_ACCOUNTS) {
    const existing = await userRepo.findOneBy({ id: account.id });
    if (existing) continue;
    await userRepo.save(
      userRepo.create({
        id: account.id,
        email: account.email,
        passwordHash,
        fullName: account.fullName,
        // Cast qua 'never' vì entity User khai báo kiểu Role từ constants.
        role: account.role as never,
        status: 'active',
        joinedAt: new Date(),
        // avatar = null theo yêu cầu "không seed hình ảnh"
        avatar: null,
        imagePublicId: null,
      }),
    );
  }
  counts.demoAccounts = DEMO_ACCOUNTS.length;

  // ─── 2. TRUNCATE content tables (không touch user/profile) ───────
  // Tắt FK constraint để xoá tự do, sau đó bật lại. Pattern lấy cảm hứng
  // từ `db-clear.ts` nhưng scope giới hạn ở content tables.
  const dataSource = AppDataSource;
  // Ép session dùng QUOTED_IDENTIFIER ON (xem comment trong db-clear.ts).
  await dataSource.query('SET QUOTED_IDENTIFIER ON');

  for (const table of CONTENT_TABLES_TRUNCATE_ORDER) {
    const fqn = `[dbo].[${table}]`;
    await dataSource.query(`ALTER TABLE ${fqn} NOCHECK CONSTRAINT ALL`);
  }

  for (const table of CONTENT_TABLES_TRUNCATE_ORDER) {
    const fqn = `[dbo].[${table}]`;
    await dataSource.query(`DELETE FROM ${fqn}`);
  }

  for (const table of CONTENT_TABLES_TRUNCATE_ORDER) {
    const fqn = `[dbo].[${table}]`;
    await dataSource.query(`ALTER TABLE ${fqn} WITH CHECK CHECK CONSTRAINT ALL`);
  }
  logger.info(
    { tables: CONTENT_TABLES_TRUNCATE_ORDER.length },
    'Content tables cleared (users + profiles untouched)',
  );

  // ─── 3. Articles (homepage article section + /admin/articles) ─────
  const feArticles = readFe<{ articles: Array<Record<string, unknown> & { id: string }> }>(
    'articles',
  ).articles;
  const articleRepo = dataSource.getRepository(Article);
  for (const a of feArticles) {
    await articleRepo.save(
      articleRepo.create({
        id: a.id,
        category: toText(a.category) || 'Tong quat',
        title: toText(a.title),
        excerpt: toText(a.excerpt) || null,
        author: toText(a.author) || null,
        readTime: Number(a.readTime ?? 5),
        // JSON có thể dùng `ts: number` (epoch ms) hoặc string ISO.
        ts: a.ts != null ? toText(a.ts) : null,
        published: a.published !== false,
        // image = null theo yêu cầu
        image: null,
        imagePublicId: null,
        body: toText(a.body) || null,
        slug: toText(a.id), // dùng id làm slug
      }),
    );
  }
  counts.articles = feArticles.length;

  // ─── 4. Courses (homepage Khoa hoc section + /admin/courses-marketing) ──
  const feCourses = readFe<{ courses: Array<Record<string, unknown> & { id: string }> }>(
    'courses',
  ).courses;
  const courseRepo = dataSource.getRepository(Course);
  for (const c of feCourses) {
    await courseRepo.save(
      courseRepo.create({
        id: c.id,
        title: toText(c.title),
        subtitle: toText(c.subtitle) || null,
        image: null, // text-only
        imagePublicId: null,
        price: Number(c.price ?? 0),
        priceLabel: toText(c.priceLabel) || null,
        originalPrice: toText(c.originalPrice) || null,
        category: toText(c.category) || null,
        level: toText(c.level) || null,
        description: toText(c.description) || null,
        outcomes: (c.outcomes as string[] | undefined) ?? null,
        duration: toText(c.duration) || null,
        sessions: c.sessions != null ? Number(c.sessions) : null,
        certificate: Boolean(c.certificate),
        featured: Boolean(c.featured),
        counselorId: null, // chưa gán TVV cụ thể
      }),
    );
  }
  counts.courses = feCourses.length;

  // ─── 5. FAQ (homepage FAQ + /admin/faq) ──────────────────────────
  const feFaqs = readFe<{ faqs: Array<Record<string, unknown> & { id: string }> }>('faq').faqs;
  const faqRepo = dataSource.getRepository(Faq);
  for (const [index, f] of feFaqs.entries()) {
    await faqRepo.save(
      faqRepo.create({
        id: toText(f.id),
        question: toText(f.question),
        answer: toText(f.answer),
        // Thứ tự trong file JSON = thứ tự hiển thị ở FE
        position: index,
      }),
    );
  }
  counts.faqs = feFaqs.length;

  // ─── 6. How it works (homepage Quy trình section) ────────────────
  const feSteps = readFe<{ steps: Array<Record<string, unknown> & { id: string }> }>(
    'how-it-works',
  ).steps;
  const stepRepo = dataSource.getRepository(HowItWorksStep);
  for (const [index, s] of feSteps.entries()) {
    await stepRepo.save(
      stepRepo.create({
        id: toText(s.id),
        // position 0-based; BE tự +1 thành "step" khi trả về FE
        position: index,
        title: toText(s.title),
        description: toText(s.description) || null,
        icon: toText(s.icon) || null,
      }),
    );
  }
  counts.howItWorks = feSteps.length;

  // ─── 7. Handouts (homepage Thư viện + /admin/library) ─────────────
  const feHandouts = readFe<{
    handouts: Array<Record<string, unknown> & { id: string }>;
  }>('handouts').handouts;
  const handoutRepo = dataSource.getRepository(HandoutDefinition);
  for (const h of feHandouts) {
    await handoutRepo.save(
      handoutRepo.create({
        id: toText(h.id),
        title: toText(h.title),
        category: toText(h.category) || 'general',
        duration: toText(h.duration) || null,
        source: toText(h.source) || null,
        description: toText(h.description) || null,
        fields: (h.fields as unknown[]) ?? null,
        // global template (admin/seed, moi counselor deu thay)
        scope: 'global',
        createdById: null,
        version: 1,
      }),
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
  const ALLOWED_TYPES = new Set([
    'government',
    'international',
    'academic',
    'association',
  ]);
  const partnerRepo = dataSource.getRepository(Partner);
  for (const p of fePartners) {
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
    const partnerType =
      typeof p.type === 'string' && ALLOWED_TYPES.has(p.type)
        ? (p.type as Partner['type'])
        : 'association';

    await partnerRepo.save(
      partnerRepo.create({
        id: toText(p.id),
        name: toText(p.name),
        // logo = null theo yêu cầu (admin tự upload sau)
        logo: null,
        imagePublicId: null,
        url: website,
        type: partnerType,
      }),
    );
  }
  counts.partners = fePartners.length;

  // ─── 9. Testimonials (homepage Cam nhan + /admin/testimonials) ───
  const feTestimonials = readFe<{
    testimonials: Array<Record<string, unknown> & { id: string }>;
  }>('testimonials').testimonials;
  const testimonialRepo = dataSource.getRepository(Testimonial);
  for (const t of feTestimonials) {
    await testimonialRepo.save(
      testimonialRepo.create({
        id: toText(t.id),
        name: toText(t.name),
        role: toText(t.role) || null,
        // JSON dùng field `text`, entity dùng `content`
        content: toText(t.text) || null,
        rating: Number(t.rating ?? 5),
        // avatar = null theo yêu cầu
        avatar: null,
        imagePublicId: null,
      }),
    );
  }
  counts.testimonials = feTestimonials.length;

  // ─── 10. Platform stats (homepage stat strip + /admin/stats) ─────
  const feStats = readFe<{ stats: Array<Record<string, unknown> & { id: string }> }>(
    'stats',
  ).stats;
  const statRepo = dataSource.getRepository(PlatformStat);
  for (const s of feStats) {
    await statRepo.save(
      statRepo.create({
        // Entity dùng `key` unique; JSON dùng `id` — gán cả 2 để BE trả đúng.
        id: `ps-${toText(s.id)}`,
        key: toText(s.id),
        value: Number(s.value ?? 0),
        suffix: toText(s.suffix) || null,
        label: toText(s.label),
        source: toText(s.source) || null,
        icon: null,
      }),
    );
  }
  counts.stats = feStats.length;

  // ─── 11. Crisis resources (homepage Hotline + /admin/crisis-resources) ──
  const feHotlines = readFe<{
    hotlines: Array<Record<string, unknown> & { id: string; name: string; phone: string }>;
  }>('crisis-resources').hotlines;
  const crisisRepo = dataSource.getRepository(CrisisResource);
  for (const h of feHotlines) {
    await crisisRepo.save(
      crisisRepo.create({
        id: toText(h.id),
        name: toText(h.name),
        phone: toText(h.phone),
        availability: toText(h.availability) || null,
        languages: (h.languages as string[] | undefined) ?? null,
        region: toText(h.region) || null,
        type:
          (h.type as 'crisis' | 'emergency' | 'psychological' | 'facility' | 'text' | undefined) ??
          'crisis',
        description: toText(h.description) || null,
      }),
    );
  }
  counts.crisisResources = feHotlines.length;

  // ─── 12. Curriculum templates (thư viện mẫu cho counselor clone) ──
  const feTemplates = readFe<{
    templates: Array<Record<string, unknown> & { id: string }>;
  }>('curriculum-templates').templates;
  const templateRepo = dataSource.getRepository(CurriculumTemplate);
  for (const t of feTemplates) {
    await templateRepo.save(
      templateRepo.create({
        id: toText(t.id),
        name: toText(t.name),
        shortTitle: toText(t.shortTitle) || null,
        description: toText(t.description) || null,
        sessionCount: Number(t.sessionCount ?? 1),
        sessionDurationMin: Number(t.sessionDurationMin ?? 50),
        minSeverity: toText(t.minSeverity) || 'mild',
        maxSeverity: toText(t.maxSeverity) || 'severe',
        targetSpecialty: (t.targetSpecialty as string[] | undefined) ?? null,
        populationSuitability: (t.populationSuitability as string[] | undefined) ?? null,
        techniques: (t.techniques as string[] | undefined) ?? null,
        source: toText(t.source) || null,
        sessions: (t.sessions as NonNullable<CurriculumTemplate['sessions']>) ?? null,
      }),
    );
  }
  counts.curriculumTemplates = feTemplates.length;

  // ─── Báo cáo tổng kết ─────────────────────────────────────────────
  logger.info({ counts, demoPassword: password }, 'Seed completed');
  console.log('\n=== SEED RESULT ===');
  for (const [key, value] of Object.entries(counts)) {
    console.log(`  ${key.padEnd(22)} ${value}`);
  }
  console.log(`\n  4 demo accounts (password: <REDACTED — see .env SEED_DEMO_PASSWORD>):`);
  for (const account of DEMO_ACCOUNTS) {
    console.log(`    ${account.role.padEnd(11)} ${account.email}`);
  }
  console.log(`\n  Image/avatar/logo: all NULL (text-only seed)`);
  console.log(`  Users + profiles + audit_logs: PRESERVED (content tables cleared only)\n`);
}

/* ─── Auto-invoke khi chạy trực tiếp `npm run seed` ────────────────── */

const isDirectRun =
  import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`;
if (isDirectRun) {
  AppDataSource.initialize()
    .then(runSeeds)
    .then(async () => {
      await AppDataSource.destroy();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error('Seed failed:', error);
      await AppDataSource.destroy().catch(() => undefined);
      process.exit(1);
    });
}
