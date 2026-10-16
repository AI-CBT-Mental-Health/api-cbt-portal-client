/**
 * Seed data — doc 20 file JSON tu frontend `cbt-portal-client/public/data/`
 * roi nhung vao MS SQL Server, kem 4 tai khoan demo.
 *
 * CHAY DUY NHAT o moi truong dev/test: `npm run seed`.
 * Production KHONG BAO GIO duoc nap du lieu demo.
 *
 * Idempotent: dung `upsert` theo PK nen chay lai nhieu lan cung an toan.
 */
import 'dotenv/config';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from 'bcryptjs';
import AppDataSource from '../data-source.js';
import { logger } from '../../core/logger/logger.js';
import { env } from '../../config/env.js';
import { normalizeSeverity } from '../../modules/phq9/domain/scoring.js';
import {
  AdminProfile,
  Alert,
  Article,
  ClientProfile,
  CounselorApproval,
  CounselorProfile,
  Course,
  CrisisResource,
  CurriculumSession,
  CurriculumTemplate,
  Exercise,
  Faq,
  HandoutDefinition,
  HowItWorksStep,
  MoodLog,
  Partner,
  PlatformStat,
  Quiz,
  QuizAssignment,
  QuizQuestion,
  RecurringRule,
  SupervisorCounselor,
  SupervisorProfile,
  Testimonial,
  TherapySession,
  TreatmentCurriculum,
  User,
} from '../entities/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/**
 * Mock JSON đã chuyển sang `public/_legacy/data/` khi hoàn tất tích hợp FE↔BE
 * (xem plan `integrate-fe-be-api`). Seed vẫn cần đọc để:
 *  - chạy lại lần đầu trên DB mới (`npm run seed`),
 *  - reset dữ liệu mẫu trên môi trường dev/test.
 * Ưu tiên `_legacy/data/`, fallback `public/data/` cho máy chưa archive.
 */
const FE_DATA_DIR_PRIMARY = resolve(HERE, '../../../../cbt-portal-client/public/_legacy/data');
const FE_DATA_DIR_FALLBACK = resolve(HERE, '../../../../cbt-portal-client/public/data');

/** Doc JSON tu frontend. Fail-fast neu thieu file. */
function readFe<T>(file: string): T {
  const primary = resolve(FE_DATA_DIR_PRIMARY, `${file}.json`);
  if (existsSync(primary)) {
    return JSON.parse(readFileSync(primary, 'utf8')) as T;
  }
  const fallback = resolve(FE_DATA_DIR_FALLBACK, `${file}.json`);
  if (existsSync(fallback)) {
    return JSON.parse(readFileSync(fallback, 'utf8')) as T;
  }
  throw new Error(`Khong tim thay file seed: ${primary} (fallback ${fallback})`);
}

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/**
 * Ep `unknown` ve chuoi, an toan voi du lieu mock.
 *
 * `String(value)` tren object tra `"[object Object]"` — ghi xuong DB la du lieu
 * rac ngay, va vi du phat hien lai muon. Mock la `JSON.parse` nen gia tri co
 * the la object/array bo ky; o day chi nhan scalar, con lai tra chuoi rong de
 * cot NOT NULL van ghi duoc gia tri rong thay vi chuoi rac.
 */
function toText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

/** JSON date co the la ISO string, khong cung format — ep ve Date hoac null. */
function toDate(value: unknown): Date | null {
  if (!value) return null;
  const d = new Date(toText(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toDateString(value: unknown): string | null {
  if (!value) return null;
  return toText(value).slice(0, 10);
}

/**
 * Bo giai FK treo trong mock data cua frontend.
 *
 * Mock khong nhat quan giua cac file: `clients.json` dung `c-001`,
 * `schedule.json` lai dung `client-001` va `counselor-1`, trong khi
 * `counselors.json` chi co `t-001`..`t-006`. Con tro nhu vay se lam INSERT
 * that bai (FK error 547) neu giu nguyen.
 *
 * Giai phap: chuan hoa id ve mot he thong bang bang tra cuu, KHONG sua file
 * mock (frontend dang dung chung).
 *
 * LUU Y: resolver KHONG ghi nho trang thai "da dung". Mot counselor duoc gan
 * cho nhieu client la chuyen binh thuong — khoa trang thai se lam mat nhung
 * lien ket do.
 */
class IdResolver {
  /** id trong mock -> id trong DB. */
  private readonly alias = new Map<string, string>();

  /** Cac id DB da duoc khai bao (dung khi can tao user "treo" cho FK). */
  private readonly known = new Set<string>();

  register(dbId: string, mockIds: readonly string[] = []): void {
    this.known.add(dbId);
    for (const mockId of mockIds) {
      // Id da co chu khong bi ghi de — thu tu khai bao la thu tu uu tien.
      if (!this.alias.has(mockId)) this.alias.set(mockId, dbId);
    }
  }

  /** Id DB co ton tai khong. */
  exists(dbId: string): boolean {
    return this.known.has(dbId);
  }

  /**
   * Tra id DB hop le cho `mockId`, hoac null neu khong ton tai.
   *
   * @param table Ten bang — chi dung de bao loi.
   * @param column Ten cot — chi dung de bao loi.
   */
  resolve(mockId: string | null | undefined, table: string, column: string): string | null {
    if (!mockId) return null;
    const dbId = this.alias.get(mockId);
    if (!dbId) {
      logger.warn(
        { mockId, table, column },
        'FK tro khong ton tai trong mock — de NULL thay vi lam that bai INSERT',
      );
      return null;
    }
    return dbId;
  }
}

/** Counselor trong JSON dung id `t-001`; entity dung `id` = user id nen giu nguyen. */
interface FeCounselor {
  id: string;
  fullName: string;
  title: string;
  specialty: string[];
  rating: number;
  totalSessions: number;
  pricePerSession: number;
  avatar: string;
  experience: number;
  bio: string;
  approach: string;
  languages: string;
  certifications: string[];
  nextAvailable: string;
  education: Array<{ year: number; degree: string; institution: string }>;
  populationSuitability: string[];
  crisisCompetent: boolean;
  maxSeverity: string;
  treatmentModalities: string[];
  sessionFormats: string[];
  location: string;
  responseTime: string;
  courseCount: number;
}

interface FeClient {
  id: string;
  fullName: string;
  email: string;
  avatar: string;
  age: number;
  gender: string;
  occupation: string;
  joinedAt: string;
  status: string;
  assignedCounselorId: string | null;
  phq9Score: number | null;
  severity: string;
  lastSessionAt: string | null;
  totalSessions: number;
  anonCode: string;
}

export async function runSeeds(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('KHONG duoc chay seed o production');
  }

  const password = env.SEED_DEMO_PASSWORD;
  const passwordHash = await hash(password, env.BCRYPT_ROUNDS);
  const counts: Record<string, number> = {};
  const ids = new IdResolver();

  // ─── 1. Users: 4 demo account + 6 counselor + 5 client + 2 supervisor + 2 admin ──
  const userRepo = AppDataSource.getRepository(User);

  /**
   * 4 tai kho demo de dang nhap thu cong.
   *
   * Email phai NAMESPACE `demo.` — JSON mock cua frontend da dung
   * `client@cbt.vn` cho client `c-001`, `therapist@cbt.vn` cho `t-001`, ...
   * Dung lai email do se vi pham `UQ_users_email`.
   */
  const demoAccounts: Array<{ id: string; email: string; fullName: string; role: string }> = [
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

  for (const account of demoAccounts) {
    const existing = await userRepo.findOneBy({ id: account.id });
    if (existing) continue;
    await userRepo.save(
      userRepo.create({
        id: account.id,
        email: account.email,
        passwordHash,
        fullName: account.fullName,
        role: account.role as never,
        status: 'active',
        joinedAt: new Date(),
      }),
    );
  }
  counts.demoAccounts = demoAccounts.length;

  // ─── 2. Counselors ─────────────────────────────────────────────────
  const feCounselors = readFe<{ counselors: FeCounselor[] }>('counselors').counselors;
  const counselorRepo = AppDataSource.getRepository(CounselorProfile);

  // `schedule.json` tro toi `counselor-1`; `counselors.json` dinh danh `t-001`.
  feCounselors.forEach((c, index) => {
    ids.register(c.id, [`counselor-${index + 1}`, `counselor-${c.id}`]);
  });

  for (const c of feCounselors) {
    // Counselor chua co user rieng trong JSON -> tao user cung mat khau demo.
    const email = `${c.id}@cbt.vn`;
    const existingUser = await userRepo.findOneBy({ id: c.id });
    if (!existingUser) {
      await userRepo.save(
        userRepo.create({
          id: c.id,
          email,
          passwordHash,
          fullName: c.fullName,
          role: 'therapist',
          avatar: c.avatar,
          status: 'active',
          joinedAt: new Date(),
        }),
      );
    } else if (c.avatar && existingUser.avatar !== c.avatar) {
      // User da ton tai nhung avatar cu (vd seed truoc khi migrate Cloudinary).
      // Cap nhat de avatar moi (URL transformation) len DB.
      existingUser.avatar = c.avatar;
      await userRepo.save(existingUser);
    }

    const profile = counselorRepo.create({
      id: `cp-${c.id}`,
      userId: c.id,
      title: c.title,
      specialty: c.specialty ?? [],
      rating: c.rating,
      totalSessions: c.totalSessions,
      pricePerSession: c.pricePerSession,
      experienceYears: c.experience,
      bio: c.bio,
      approach: c.approach,
      // JSON dung string "Tieng Viet, Tieng Anh" -> tach thanh simple-json.
      languages: c.languages ? c.languages.split(',').map((s) => s.trim()) : [],
      certifications: c.certifications ?? [],
      nextAvailableAt: toDate(c.nextAvailable),
      education: c.education ?? null,
      populationSuitability: c.populationSuitability ?? [],
      crisisCompetent: Boolean(c.crisisCompetent),
      maxSeverity: normalizeSeverity(c.maxSeverity) ?? undefined,
      treatmentModalities: c.treatmentModalities ?? [],
      sessionFormats: c.sessionFormats ?? [],
      location: c.location,
      responseTime: c.responseTime,
      courseCount: c.courseCount ?? 0,
    });
    await counselorRepo.save(profile);
  }
  counts.counselors = feCounselors.length;

  // ─── 3. Clients ────────────────────────────────────────────────────
  const feClients = readFe<{ clients: FeClient[] }>('clients').clients;
  const clientRepo = AppDataSource.getRepository(ClientProfile);

  /**
   * Dang ky alias cho tung client. `schedule.json` tro toi `client-001`
   * trong khi `clients.json` dinh danh la `c-001` — ca hai cung mot nguoi.
   * Thu tu khai bao quan trong: id trong `clients.json` la "chu".
   */
  feClients.forEach((c, index) => {
    const aliases = [c.id, `client-00${index + 1}`, `client-${c.id}`];
    ids.register(c.id, aliases.filter((a) => a !== c.id));
    ids.register(c.id, [c.id]);
  });

  for (const c of feClients) {
    const existingClient = await userRepo.findOneBy({ id: c.id });
    if (!existingClient) {
      await userRepo.save(
        userRepo.create({
          id: c.id,
          email: c.email,
          passwordHash,
          fullName: c.fullName,
          avatar: c.avatar,
          role: 'client',
          status: 'active',
          joinedAt: toDate(c.joinedAt),
        }),
      );
    } else if (c.avatar && existingClient.avatar !== c.avatar) {
      existingClient.avatar = c.avatar;
      await userRepo.save(existingClient);
    }

    // Counselor co that khong co trong `counselors.json` (vd `t-007`) -> NULL.
    const assigned = c.assignedCounselorId
      ? ids.resolve(c.assignedCounselorId, 'client_profiles', 'assigned_counselor_id')
      : null;

    const profile = clientRepo.create({
      id: `clp-${c.id}`,
      userId: c.id,
      age: c.age,
      gender: c.gender,
      occupation: c.occupation,
      status: c.status,
      phq9Score: c.phq9Score,
      // JSON dung `moderately_severe` (underscore) -> chuan hoa hyphen-case.
      severity: normalizeSeverity(c.severity) ?? undefined,
      lastSessionAt: toDate(c.lastSessionAt),
      totalSessions: c.totalSessions,
      anonCode: c.anonCode,
      assignedCounselorId: assigned,
    });
    await clientRepo.save(profile);
  }
  counts.clients = feClients.length;

  // ─── 4. Admins + Supervisors + Approvals ────────────────────────────
  const feAdmins = readFe<{
    admins: Array<{ id: string; fullName: string; email: string; role: string; joinedAt: string }>;
    supervisors: Array<{
      id: string;
      fullName: string;
      email: string;
      joinedAt: string;
      supervisees: string[];
    }>;
    approvals: Array<{
      id: string;
      counselorName: string;
      email: string;
      submittedAt: string;
      specialty: string;
      experience: number;
      status: string;
    }>;
  }>('admins');

  const adminRepo = AppDataSource.getRepository(AdminProfile);
  for (const a of feAdmins.admins) {
    if (!(await userRepo.exists({ where: { id: a.id } }))) {
      await userRepo.save(
        userRepo.create({
          id: a.id,
          email: a.email,
          passwordHash,
          fullName: a.fullName,
          role: 'admin',
          status: 'active',
          joinedAt: toDate(a.joinedAt),
        }),
      );
    }
    await adminRepo.save(
      adminRepo.create({ id: `apf-${a.id}`, userId: a.id, department: 'Quan tri', note: null }));
  }
  counts.admins = feAdmins.admins.length;

  const supervisorRepo = AppDataSource.getRepository(SupervisorProfile);
  const linkRepo = AppDataSource.getRepository(SupervisorCounselor);
  for (const s of feAdmins.supervisors) {
    if (!(await userRepo.exists({ where: { id: s.id } }))) {
      await userRepo.save(
        userRepo.create({
          id: s.id,
          email: s.email,
          passwordHash,
          fullName: s.fullName,
          role: 'supervisor',
          status: 'active',
          joinedAt: toDate(s.joinedAt),
        }),
      );
    }
    await supervisorRepo.save(
      supervisorRepo.create({
        id: `sp-${s.id}`,
        userId: s.id,
        title: 'Giam doc tranh lien',
        bio: null,
        specialties: [],
      }));
    for (const mockCounselorId of s.supervisees ?? []) {
      // `supervisees` trong mock dung id he khac (`t-001` hoac `counselor-1`).
      const counselorId = ids.resolve(mockCounselorId, 'supervisor_counselor', 'counselor_id');
      if (!counselorId) continue;
      const linkId = `scl-${s.id}-${counselorId}`;
      await linkRepo.save(linkRepo.create({ id: linkId, supervisorId: s.id, counselorId }));
    }
  }
  counts.supervisors = feAdmins.supervisors.length;
  counts.supervisorLinks = feAdmins.supervisors.reduce((n, s) => n + (s.supervisees?.length ?? 0), 0);

  const approvalRepo = AppDataSource.getRepository(CounselorApproval);
  for (const ap of feAdmins.approvals) {
    // Approval tham chieu counselor chua ton tai -> tao user pending de FK hop le.
    if (!(await userRepo.exists({ where: { id: ap.id } }))) {
      await userRepo.save(
        userRepo.create({
          id: ap.id,
          email: ap.email,
          passwordHash,
          fullName: ap.counselorName,
          role: 'therapist',
          status: 'inactive',
          joinedAt: toDate(ap.submittedAt),
        }),
      );
    }
    await approvalRepo.save(
      approvalRepo.create({
        id: `cap-${ap.id}`,
        counselorId: ap.id,
        status: (ap.status as 'pending' | 'approved' | 'rejected') ?? 'pending',
        reviewedById: null,
        reviewedAt: null,
        reason: `${ap.specialty} — ${ap.experience} nam kinh nghiem`,
      }));
  }
  counts.counselorApprovals = feAdmins.approvals.length;

  // ─── 5. Alerts ─────────────────────────────────────────────────────
  const feAlerts = readFe<{
    alerts: Array<{
      id: string;
      clientId: string | null;
      counselorId: string | null;
      severity: string;
      type: string;
      title: string;
      description: string | null;
      createdAt: string;
      status: string;
      assignedTo: string | null;
    }>;
  }>('alerts').alerts;
  const alertRepo = AppDataSource.getRepository(Alert);
  for (const a of feAlerts) {
    await alertRepo.save(
      alertRepo.create({
        id: a.id,
        clientId: ids.resolve(a.clientId, 'alerts', 'client_id'),
        counselorId: ids.resolve(a.counselorId, 'alerts', 'counselor_id'),
        // JSON co `in-review` — mapping sang trang thai trong DB.
        severity: (a.severity as 'low' | 'medium' | 'high') ?? 'medium',
        type: a.type,
        title: a.title,
        description: a.description,
        triggeredAt: toDate(a.createdAt),
        status: mapAlertStatus(a.status),
        assignedToId: a.assignedTo
          ? ids.resolve(a.assignedTo, 'alerts', 'assigned_to_id')
          : null,
        resolutionNotes: null,
        resolvedAt: null,
      }));
  }
  counts.alerts = feAlerts.length;

  // ─── 6. Therapy sessions + recurring rules ─────────────────────────
  const feSchedule = readFe<{
    sessions: Array<Record<string, unknown>>;
    recurringRules: Array<Record<string, unknown>>;
  }>('schedule');
  const ruleRepo = AppDataSource.getRepository(RecurringRule);
  for (const r of feSchedule.recurringRules ?? []) {
    await ruleRepo.save(
      ruleRepo.create({
        id: String(r.id),
        frequency: (r.frequency as 'daily' | 'weekly' | 'monthly') ?? 'weekly',
        interval: Number(r.interval ?? 1),
        byDay: (r.byDay as number[]) ?? null,
        timeOfDay: (r.timeOfDay as string) ?? null,
        startDate: toDateString(r.startDate),
        endDate: toDateString(r.endDate),
        count: r.count != null ? Number(r.count) : null,
        exceptions: (r.exceptions as string[]) ?? null,
      }));
  }
  counts.recurringRules = feSchedule.recurringRules?.length ?? 0;

  const sessionRepo = AppDataSource.getRepository(TherapySession);
  // `schedule.json` va `sessions.json` deu la buoi hen — gop ca hai.
  const feSessions = readFe<{ sessions: Array<Record<string, unknown>> }>('sessions').sessions;
  const allSessions = [...(feSchedule.sessions ?? []), ...feSessions];
  const seenSessionIds = new Set<string>();

  for (const s of allSessions) {
    const id = String(s.id);
    if (seenSessionIds.has(id)) continue;
    seenSessionIds.add(id);
    await sessionRepo.save(
      sessionRepo.create({
        id,
        clientId: ids.resolve(s.clientId as string, 'therapy_sessions', 'client_id'),
        clientName: (s.clientName as string) ?? null,
        counselorId: ids.resolve(s.counselorId as string, 'therapy_sessions', 'counselor_id'),
        courseId: (s.courseId as string) ?? null,
        sessionNumber: s.sessionNumber != null ? Number(s.sessionNumber) : null,
        title: (s.title as string) ?? null,
        scheduledAt: toDate(s.scheduledAt),
        durationMin: Number(s.duration ?? 50),
        status: mapSessionStatus(s.status as string),
        type: (s.type as string) ?? 'video',
        videoUrl: (s.videoUrl as string) ?? null,
        notes: (s.notes as string) ?? null,
        recurringRuleId: null,
      }));
  }
  counts.therapySessions = allSessions.length;

  // ─── 7. Curricula + templates ──────────────────────────────────────
  const feCurricula = readFe<{
    curricula: Array<Record<string, unknown> & { id: string; sessions: Array<Record<string, unknown>> }>;
  }>('curricula').curricula;
  const curriculumRepo = AppDataSource.getRepository(TreatmentCurriculum);
  const curriculumSessionRepo = AppDataSource.getRepository(CurriculumSession);

  for (const c of feCurricula) {
    await curriculumRepo.save(
      curriculumRepo.create({
        id: c.id,
        title: String(c.title),
        shortTitle: (c.shortTitle as string) ?? null,
        summary: (c.summary as string) ?? null,
        targetSpecialty: (c.targetSpecialty as string[]) ?? [],
        minSeverity: normalizeSeverity(c.minSeverity as string) ?? 'mild',
        maxSeverity: normalizeSeverity(c.maxSeverity as string) ?? 'severe',
        populationSuitability: (c.populationSuitability as string[]) ?? [],
        sessionCount: Number(c.sessionCount ?? 1),
        sessionDurationMin: Number(c.sessionDurationMin ?? 50),
        format: (c.format as string) ?? 'video',
        techniques: (c.techniques as string[]) ?? [],
        source: (c.source as string) ?? null,
        templateId: null,
        authorCounselorId: (c.authorCounselorId as string) ?? null,
      }));
    for (const s of c.sessions ?? []) {
      await curriculumSessionRepo.save(
        curriculumSessionRepo.create({
          id: `cs-${c.id}-${toText(s.number)}`,
          curriculumId: c.id,
          number: Number(s.number),
          title: toText(s.title ?? `Buoi ${toText(s.number)}`),
          durationMin: s.durationMin != null ? Number(s.durationMin) : Number(c.sessionDurationMin ?? 50),
          objectives: (s.objectives as string[]) ?? [],
          agenda: (s.agenda as string[]) ?? [],
        }));
    }
  }
  counts.curricula = feCurricula.length;
  counts.curriculumSessions = feCurricula.reduce((n, c) => n + (c.sessions?.length ?? 0), 0);

  const feTemplates = readFe<{ templates: Array<Record<string, unknown> & { id: string }> }>(
    'curriculum-templates',
  ).templates;
  const templateRepo = AppDataSource.getRepository(CurriculumTemplate);
  for (const t of feTemplates) {
    await templateRepo.save(
      templateRepo.create({
        id: t.id,
        name: String(t.name),
        shortTitle: (t.shortTitle as string) ?? null,
        description: (t.description as string) ?? null,
        sessionCount: Number(t.sessionCount ?? 1),
        sessionDurationMin: Number(t.sessionDurationMin ?? 50),
        minSeverity: normalizeSeverity(t.minSeverity as string) ?? 'mild',
        maxSeverity: normalizeSeverity(t.maxSeverity as string) ?? 'severe',
        targetSpecialty: (t.targetSpecialty as string[]) ?? [],
        populationSuitability: (t.populationSuitability as string[]) ?? [],
        techniques: (t.techniques as string[]) ?? [],
        source: (t.source as string) ?? null,
        sessions: (t.sessions as NonNullable<CurriculumTemplate['sessions']>) ?? null,
      }));
  }
  counts.curriculumTemplates = feTemplates.length;

  // ─── 8. Handouts ───────────────────────────────────────────────────
  const feHandouts = readFe<{ handouts: Array<Record<string, unknown> & { id: string }> }>(
    'handouts',
  ).handouts;
  const handoutRepo = AppDataSource.getRepository(HandoutDefinition);
  for (const h of feHandouts) {
    await handoutRepo.save(
      handoutRepo.create({
        id: h.id,
        title: String(h.title),
        category: (h.category as string) ?? 'general',
        duration: (h.duration as string) ?? null,
        source: (h.source as string) ?? null,
        description: (h.description as string) ?? null,
        fields: (h.fields as unknown[]) ?? null,
        // Seed luon la global template (admin/seed, moi counselor deu thay).
        scope: 'global',
        createdById: null,
        version: 1,
      }));
  }
  counts.handouts = feHandouts.length;

  // ─── 9. Exercises ──────────────────────────────────────────────────
  const feExercises = readFe<{
    exercises: Array<
      Record<string, unknown> & {
        id: string;
        grade?: { score: number; feedback: string; gradedAt: string };
      }
    >;
  }>('exercises').exercises;
  const exerciseRepo = AppDataSource.getRepository(Exercise);
  for (const e of feExercises) {
    await exerciseRepo.save(
      exerciseRepo.create({
        id: e.id,
        clientId: ids.resolve(String(e.clientId), 'exercises', 'client_id') ?? '',
        counselorId: ids.resolve(e.counselorId as string, 'exercises', 'counselor_id'),
        title: String(e.title),
        description: (e.description as string) ?? null,
        dueDate: toDateString(e.dueDate),
        sessionId: (e.sessionId as string) ?? null,
        status: mapExerciseStatus(e.status as string),
        submittedAt: toDate(e.submittedAt),
        answer: (e.answer as Record<string, unknown>) ?? null,
        gradeScore: e.grade?.score ?? null,
        gradeFeedback: e.grade?.feedback ?? null,
        gradedById: e.grade ? toText(e.counselorId) : null,
      }));
  }
  counts.exercises = feExercises.length;

  // ─── 10. Quizzes + questions + assignments ─────────────────────────
  const feQuiz = readFe<{
    quizzes: Array<Record<string, unknown> & { id: string; questions: unknown[] }>;
    assignments: Array<Record<string, unknown> & { id: string; quizId: string }>;
  }>('quiz-assignments');
  const quizRepo = AppDataSource.getRepository(Quiz);
  const quizQuestionRepo = AppDataSource.getRepository(QuizQuestion);
  const quizAssignmentRepo = AppDataSource.getRepository(QuizAssignment);

  for (const q of feQuiz.quizzes) {
    await quizRepo.save(
      quizRepo.create({
        id: q.id,
        title: String(q.title),
        description: (q.description as string) ?? null,
        passingScore: Number(q.passingScore ?? 70),
        showFeedback: (q.showFeedback as string) ?? 'after-submit',
      }));
    for (const [index, raw] of asArray<Record<string, unknown>>(q.questions).entries()) {
      await quizQuestionRepo.save(
        quizQuestionRepo.create({
          id: `${q.id}-q${index + 1}`,
          quizId: q.id,
          type: (raw.type as never) ?? 'mcq',
          prompt: toText(raw.prompt),
          points: Number(raw.points ?? 1),
          explanation: (raw.explanation as string) ?? null,
          topic: (raw.topic as string) ?? null,
          scope: 'global',
          payload: raw,
          createdById: null,
        }));
    }
  }
  counts.quizzes = feQuiz.quizzes.length;
  counts.quizQuestions = feQuiz.quizzes.reduce((n, q) => n + (q.questions?.length ?? 0), 0);

  // Question bank 29 cau dung chung cho counselor tao quiz rieng.
  const feBank = readFe<{ questions: Array<Record<string, unknown> & { id: string }> }>(
    'question-bank',
  );
  for (const q of feBank.questions) {
    await quizQuestionRepo.save(
      quizQuestionRepo.create({
        id: q.id,
        // NULL = cau ngan hang dung chung, khong thuoc quiz nao.
        quizId: null,
        type: (q.type as never) ?? 'mcq',
        prompt: toText(q.prompt),
        points: Number(q.points ?? 1),
        explanation: (q.explanation as string) ?? null,
        topic: (q.topic as string) ?? null,
        scope: (q.scope as string) ?? 'global',
        payload: q,
        createdById: (q.createdBy as string) ?? null,
      }));
  }
  counts.questionBank = feBank.questions.length;

  for (const a of feQuiz.assignments) {
    await quizAssignmentRepo.save(
      quizAssignmentRepo.create({
        id: a.id,
        therapistId: ids.resolve(a.therapistId as string, 'quiz_assignments', 'therapist_id'),
        clientId: ids.resolve(String(a.clientId), 'quiz_assignments', 'client_id') ?? '',
        clientName: (a.clientName as string) ?? null,
        courseId: (a.courseId as string) ?? null,
        sessionId: a.sessionId != null ? Number(a.sessionId) : null,
        quizId: a.quizId,
        dueDate: toDate(a.dueDate),
        status: mapQuizAssignmentStatus(a.status as string),
        score: a.score != null ? Number(a.score) : null,
        maxScore: a.maxScore != null ? Number(a.maxScore) : null,
        completedAt: toDate(a.completedAt),
      }));
  }
  counts.quizAssignments = feQuiz.assignments.length;

  // ─── 11. Crisis resources ──────────────────────────────────────────
  const feCrisis = readFe<{
    hotlines: Array<Record<string, unknown> & { id: string; name: string; phone: string }>;
  }>('crisis-resources').hotlines;
  const crisisRepo = AppDataSource.getRepository(CrisisResource);
  for (const h of feCrisis) {
    await crisisRepo.save(
      crisisRepo.create({
        id: h.id,
        name: h.name,
        phone: h.phone,
        availability: (h.availability as string) ?? null,
        languages: (h.languages as string[]) ?? null,
        region: (h.region as string) ?? null,
        type: (h.type as 'crisis' | 'emergency' | 'psychological' | 'facility' | 'text') ?? 'crisis',
        description: (h.description as string) ?? null,
      }));
  }
  counts.crisisResources = feCrisis.length;

  // ─── 12. Content ───────────────────────────────────────────────────
  const courseRepo = AppDataSource.getRepository(Course);
  const feCourses = readFe<{ courses: Array<Record<string, unknown> & { id: string }> }>('courses')
    .courses;
  for (const c of feCourses) {
    await courseRepo.save(
      courseRepo.create({
        id: c.id,
        title: String(c.title),
        subtitle: (c.subtitle as string) ?? null,
        image: (c.image as string) ?? null,
        price: Number(c.price ?? 0),
        priceLabel: (c.priceLabel as string) ?? null,
        originalPrice: (c.originalPrice as string) ?? null,
        category: (c.category as string) ?? null,
        level: (c.level as string) ?? null,
        description: (c.description as string) ?? null,
        outcomes: (c.outcomes as string[]) ?? null,
        duration: (c.duration as string) ?? null,
        sessions: c.sessions != null ? Number(c.sessions) : null,
        certificate: Boolean(c.certificate),
        featured: Boolean(c.featured),
        counselorId: null,
      }));
  }
  counts.courses = feCourses.length;

  const articleRepo = AppDataSource.getRepository(Article);
  const feArticles = readFe<{ articles: Array<Record<string, unknown> & { id: string }> }>('articles')
    .articles;
  for (const a of feArticles) {
    await articleRepo.save(
      articleRepo.create({
        id: a.id,
        category: (a.category as string) ?? 'Tổng quát',
        title: String(a.title),
        excerpt: (a.excerpt as string) ?? null,
        author: (a.author as string) ?? null,
        readTime: Number(a.readTime ?? 5),
        ts: a.ts != null ? toText(a.ts) : null,
        published: a.published !== false,
        image: (a.image as string) ?? null,
        body: (a.body as string) ?? null,
        slug: String(a.id),
      }));
  }
  counts.articles = feArticles.length;

  const faqRepo = AppDataSource.getRepository(Faq);
  const feFaqs = readFe<{ faqs: Array<Record<string, unknown> & { id: string }> }>('faq').faqs;
  for (const [index, f] of feFaqs.entries()) {
    await faqRepo.save(
      faqRepo.create({
        id: f.id,
        question: String(f.question),
        answer: String(f.answer),
        // Vi tri: FE sap xep theo thu tu file, giu de hien thi dung.
        position: index,
      }));
  }
  counts.faqs = feFaqs.length;

  const stepRepo = AppDataSource.getRepository(HowItWorksStep);
  const feSteps = readFe<{ steps: Array<Record<string, unknown> & { id: string }> }>('how-it-works')
    .steps;
  for (const [index, s] of feSteps.entries()) {
    await stepRepo.save(
      stepRepo.create({
        id: s.id,
        position: index,
        title: String(s.title),
        description: (s.description as string) ?? null,
        icon: (s.icon as string) ?? null,
      }));
  }
  counts.howItWorks = feSteps.length;

  const partnerRepo = AppDataSource.getRepository(Partner);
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
  // Sửa 2026-10-11: trước đây seed lưu `fullName` (label tiếng Việt) vào cột
  // `logo` và `type` (enum) vào cột `url` — cả 2 đều là text không phải URL
  // khiến FE render đúng pattern nhưng SmartImage.toCdnUrl() build URL
  // Cloudinary với `fullName` làm publicId → 404 trên landing + admin.
  // Fix: để `logo=null` (admin tự upload ảnh), lưu `url=website` thật, lưu
  // `type=enum` để TrustBadges ở FE render được category label.
  const ALLOWED_TYPES = new Set([
    'government',
    'international',
    'academic',
    'association',
  ]);
  for (const p of fePartners) {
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
      typeof p.type === 'string' && ALLOWED_TYPES.has(p.type) ? p.type : 'association';
    await partnerRepo.save(
      partnerRepo.create({
        id: p.id,
        name: String(p.name),
        logo: null,
        url: website,
        type: partnerType,
      }),
    );
  }
  counts.partners = fePartners.length;

  const testimonialRepo = AppDataSource.getRepository(Testimonial);
  const feTestimonials = readFe<{
    testimonials: Array<Record<string, unknown> & { id: string }>;
  }>('testimonials').testimonials;
  for (const t of feTestimonials) {
    await testimonialRepo.save(
      testimonialRepo.create({
        id: t.id,
        name: String(t.name),
        role: (t.role as string) ?? null,
        content: (t.text as string) ?? null,
        rating: Number(t.rating ?? 5),
        avatar: (t.avatar as string) ?? null,
      }));
  }
  counts.testimonials = feTestimonials.length;

  const statRepo = AppDataSource.getRepository(PlatformStat);
  const feStats = readFe<{ stats: Array<Record<string, unknown> & { id: string }> }>('stats').stats;
  for (const s of feStats) {
    await statRepo.save(
      statRepo.create({
        // Entity dung `key` unique, JSON dung `id`.
        id: `ps-${s.id}`,
        key: String(s.id),
        value: Number(s.value ?? 0),
        suffix: (s.suffix as string) ?? null,
        label: String(s.label),
        source: (s.source as string) ?? null,
        icon: null,
      }));
  }
  counts.stats = feStats.length;

  // ─── 13. Mood logs ─────────────────────────────────────────────────
  // JSON moods thuoc bang `mood_logs` voi `logged_on` la ngay.
  const feMoods = readFe<{
    moods: Array<Record<string, unknown> & { id: string; clientId: string }>;
  }>('moods').moods;
  const moodRepo = AppDataSource.getRepository(MoodLog);
  for (const m of feMoods) {
    await moodRepo.save(
      moodRepo.create({
        id: m.id,
        clientId: ids.resolve(m.clientId, 'mood_logs', 'client_id') ?? '',
        loggedOn: toDateString(m.date) ?? new Date().toISOString().slice(0, 10),
        mood: Number(m.mood ?? 5),
        energy: Number(m.energy ?? 5),
        anxiety: Number(m.anxiety ?? 5),
        sleep: Number(m.sleep ?? 5),
        note: (m.note as string) ?? null,
      }));
  }
  counts.moodLogs = feMoods.length;

  logger.info({ counts, demoPassword: password }, 'Seed hoan tat');
  console.log('\n=== KET QUA SEED ===');
  for (const [key, value] of Object.entries(counts)) {
    console.log(`  ${key.padEnd(22)} ${value}`);
  }
  console.log(`\n  4 demo account (mat khau: ${password}):`);
  for (const account of demoAccounts) {
    console.log(`    ${account.role.padEnd(11)} ${account.email}`);
  }
  console.log('');
}

/** JSON dung `in-review` / `open` — map sang trang thai trong DB. */
function mapAlertStatus(status: string): 'pending' | 'acknowledged' | 'resolved' | 'dismissed' {
  switch (status) {
    case 'resolved':
    case 'closed':
      return 'resolved';
    case 'dismissed':
      return 'dismissed';
    case 'in-review':
    case 'in_review':
    case 'acknowledged':
      return 'acknowledged';
    default:
      return 'pending';
  }
}

/**
 * Buoi hen: mock tron ve hai he ten (`in_progress` o `schedule.json`,
 * `in-progress` o `sessions.json`). Backend chon mot he chuan: underscore
 * `in_progress`, khop voi UI cua frontend (`SessionEvent.jsx`, `icsExporter.js`).
 */
function mapSessionStatus(
  status: string | undefined,
): 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'no-show' {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'no-show':
    case 'no_show':
    case 'absent':
      return 'no-show';
    // Ca hai bien the deu dua ve `in_progress` — buoi dang dien ra.
    case 'in_progress':
    case 'in-progress':
    case 'ongoing':
      return 'in_progress';
    default:
      return 'scheduled';
  }
}

/**
 * Bai tap: mock dung `not-started` / `in-progress` / `graded`, entity dung
 * `assigned` / `submitted` / `graded`. `not-started` -> `assigned` vi day la
 * trang thai "moi giao, chua lam gi".
 */
function mapExerciseStatus(
  status: string | undefined,
): 'assigned' | 'in_progress' | 'submitted' | 'graded' {
  switch (status) {
    case 'graded':
      return 'graded';
    case 'submitted':
    case 'in-progress':
    case 'in_progress':
      return 'submitted';
    case 'not-started':
    case 'not_started':
    case 'new':
    case 'assigned':
      return 'assigned';
    default:
      return 'assigned';
  }
}

/**
 * Bai quiz: FE tinh `overdue` theo `dueDate` (`assignmentFilters.js`), khong
 * luu rieng. Mock van ghi `overdue` cho 1 ban, nen map nguoc ve trang thai
 * goc de API suy lai dung nhu FE.
 */
function mapQuizAssignmentStatus(
  status: string | undefined,
): 'assigned' | 'in_progress' | 'completed' {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'in_progress':
    case 'in-progress':
      return 'in_progress';
    // `overdue` la trang thai tinh ra bien, khong phai gia tri luu tru.
    case 'overdue':
      return 'in_progress';
    default:
      return 'assigned';
  }
}

// Chay truc tiep khi `npm run seed`.
if (process.argv[1] && process.argv[1].endsWith('run-seeds.ts')) {
  AppDataSource.initialize()
    .then(runSeeds)
    .then(async () => {
      await AppDataSource.destroy();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error('Seed that bai:', error);
      await AppDataSource.destroy().catch(() => undefined);
      process.exit(1);
    });
}
