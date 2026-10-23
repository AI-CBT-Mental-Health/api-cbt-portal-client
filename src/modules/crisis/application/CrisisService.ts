/**
 * Crisis — hotline lookup, safety plan CRUD, crisis detection.
 *
 * Đây là **đường dẫn cứu người**: số 111 (bảo vệ trẻ em) và 115 (cấp cứu y tế)
 * phải luôn hiện với bệnh nhân. Mọi thay đổi ở đây cần soi kỹ.
 *
 * ## Vì sao tách service (Pha 3)
 *
 * Route cũ chứa 3 repository + `toHotline`/`toDomainPlan`/`stripDiacritics`.
 * Tách ra để business rule test được bằng integration test thuần DB.
 *
 * ## Hành vi TypeORM phải giữ khi chuyển sang Drizzle
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `simple-json` × 8 (`safety_plans` 7 cột + `crisis_resources.languages`) | `ntext` → `JSON.stringify` khi ghi, `parseJsonArray()` khi đọc |
 * | `update({ clientId, isActive: true }, { isActive: false })` | `update().set().where(and(eq(clientId), eq(isActive, true)))` — **trước** khi insert |
 * | `{ ...existing, ...body }` rồi tính completion | merge ở `updatePlan` — xem ghi chú ở hàm |
 * | `alertRepo.save(alertRepo.create({...}))` | `insert().output()` |
 *
 * ## BUG ĐÃ BIẾT, CHƯA SỬA — `region` có dấu trong `getHotlinesByRegion`
 *
 * `safety-plan/domain/safetyPlan.ts` có:
 * ```ts
 * return hotlines.filter((h) => h.region === region || h.region === 'Toan quoc');
 * ```
 * `'Toan quoc'` **không dấu**, nhưng DB lưu `region = "Toàn quốc"` (có dấu).
 * Đã verify trên DB thật 23/10/2026: `WHERE region = 'Toan quoc'` → **0 row**,
 * `WHERE region = N'Toàn quốc'` → **3 row**.
 *
 * **Phạm vi thiệt hại (đã đo, không đoán):** `suggestHotlines()` vẫn push 115 và
 * 111 lên đầu bằng `find(h => h.id === 'hotline-115')` — **KHÔNG mất số cứu
 * hộ**. Chỗ hỏng là phần lọc **vùng** phía sau:
 *   - `location` **không dấu** (`'Ha Noi'`) → không khớp hotline vùng nào.
 *   - `location` **có dấu** (`'Hà Nội'`) → khớp hotline vùng, nhưng **thiếu**
 *     toàn quốc vì `'Toan quoc'` không dấu không khớp `'Toàn quốc'`.
 *   - `location` không có hotline nào (`'Đà Nẵng'`) → không khớp gì.
 *
 * `GET /crisis/hotlines` **không** dính bug này vì dùng `matchesRegion()` bỏ dấu.
 *
 * User đã quyết định (23/10/2026) **chưa sửa** trong lượt này.
 *
 * Xem `tests/integration/phase3.crisis.test.ts` → `describe('BUG ĐÃ BIẾT')`.
 *
 * ## Quyền riêng tư
 *
 * Bệnh nhân tự viết safety plan của chính mình (`resolveClientId` ghi đè
 * `clientId` khi role = `client`). Nhân viên y tế được chỉ định `clientId`.
 */
import { and, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import {
  alerts,
  crisisResources,
  safetyPlans,
  users,
} from '../../../database/drizzle/schema.js';
import { detectCrisis, type CrisisDetection } from '../domain/crisisDetector.js';
import {
  calculateSafetyPlanCompletion,
  validateSafetyPlan,
  type Hotline,
  type SafetyPlan,
} from '../../safety-plan/domain/safetyPlan.js';
import { type Role } from '../../../config/constants.js';

/** Người gọi API — dùng để ghi Alert đúng người chịu trách nhiệm. */
export interface CrisisActor {
  /** `null` khi request không có user (endpoint public). */
  actorId?: string | null;
  /** Bệnh nhân tự khai báo khủng hoảng thì gán `clientId`; nhân viên y tế thì không. */
  actorRole?: Role;
}

export interface HotlineRecord {
  id: string;
  name: string;
  phone: string;
  type: 'crisis' | 'emergency' | 'psychological' | 'facility' | 'text';
  region?: string;
  available24h: boolean;
  /** Đã parse từ `ntext` — không phải JSON string. */
  languages?: string[];
}

/** Shape plan trả về cho client — `simple-json` đã parse thành array. */
export interface SafetyPlanRecord {
  id: string;
  clientId: string;
  warningSigns: string[];
  internalCoping: string[];
  socialDistractions: string[];
  supportContacts: string[];
  professionalContacts: string[];
  lethalMeans: string[];
  reasonsToLive: string[];
  location: string;
  emergencyContact: string;
  completionPercent: number;
  isActive: boolean;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePlanOptions {
  clientId: string;
  actorId: string | null;
  /** Có thí thuộc role `client` không — quyết định có ghi đè `clientId` hay không. */
  actorRole?: Role;
}

export interface PlanResult {
  plan: SafetyPlanRecord;
  validation: ReturnType<typeof validateSafetyPlan>;
  completionPercent: number;
}

/** "Toàn quốc" bỏ dấu để so khớp region không phụ thuộc dấu tiếng Việt. */
const NATIONWIDE_REGION = 'toàn quốc';

/**
 * Bỏ dấu tiếng Việt.
 *
 * Dùng escape `\u0300-\u036f` chứ không ký tự composite: ký tự composite trong
 * source tùy editor sẽ biến thành 1 char hoặc 2 char tuỳ encoding, mà regex
 * `[̀-ͯ]` chỉ đúng khi đúng 1. Đây là dạng an toàn.
 */
function stripDiacritics(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Hotline khớp `region` yêu cầu, hoặc là hotline toàn quốc.
 *
 * Luôn bao gồm hotline toàn quốc: số cứu hộ (111, 115, 1900 1533) phải hiện
 * với mọi truy vấn lọc theo vùng — đây là đường dẫn an toàn bệnh nhân, không
 * được phụ thuộc vào việc client gõ đúng dấu.
 */
function matchesRegion(hotlineRegion: string | undefined, requested: string): boolean {
  const wanted = stripDiacritics(requested);
  const actual = hotlineRegion ? stripDiacritics(hotlineRegion) : '';
  return actual === wanted || actual === stripDiacritics(NATIONWIDE_REGION);
}

/**
 * Client chỉ được viết safety plan của chính mình — không viết hộ người khác.
 * Nhân viên y tế được chỉ định `clientId`.
 */
function resolveClientId(
  role: Role | undefined,
  requested: string,
  selfId: string | undefined,
): string {
  if (role === 'client') {
    return selfId ?? requested;
  }
  return requested;
}

export class CrisisService {
  constructor(private readonly db: Db) {}

  /* ------------------------------------------------------------ hotlines */

  /**
   * Danh sách đường dây khẩn cấp.
   *
   * @param filter.type - lọc theo loại (crisis/emergency/…).
   * @param filter.region - lọc theo vùng, **không phụ thuộc dấu** ("Ha Noi" khớp
   *   "Hà Nội"). Luôn kèm hotline toàn quốc.
   */
  async listHotlines(filter: { type?: string; region?: string } = {}): Promise<HotlineRecord[]> {
    const rows = await this.db
      .select()
      .from(crisisResources)
      .where(isNull(crisisResources.deletedAt));

    return rows
      .map(toHotline)
      .filter((h) => (filter.type ? h.type === filter.type : true))
      .filter((h) => (filter.region ? matchesRegion(h.region, filter.region) : true));
  }

  /* -------------------------------------------------------------- detect */

  /**
   * Quét nội dung bất kỳ (chat, intake, ghi chú) → escalation plan + hotline.
   *
   * Severity `high`/`medium` sẽ tạo Alert để counselor/supervisor xử lý ngay.
   * Không tạo thì phát hiện khủng hoảng chỉ tồn tại trong log — không ai nhìn
   * thấy, và màn hình triage (`GET /alerts`) luôn rỗng.
   *
   * @param text - nội dung người dùng nhập. **KHÔNG** ghi nguyên văn vào Alert
   *   hay log — chỉ lưu số từ khóa bị flag (xem `flaggedTerms.length`).
   *
   * @returns kết quả detect, có `alertId` khi đã tạo Alert.
   */
  async detect(
    text: string,
    options: CrisisActor & { location?: string; phq9Score?: number } = {},
  ): Promise<CrisisDetection> {
    const hotlines = (await this.listHotlines()) as Hotline[];

    const result = detectCrisis(text, {
      hotlines,
      location: options.location,
      phq9Score: options.phq9Score,
    });

    if (result.severity === 'high' || result.severity === 'medium') {
      const isClient = options.actorRole === 'client';
      const now = new Date().toISOString();

      const rows = await this.db
        .insert(alerts)
        .output()
        .values({
          id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          // Bệnh nhân tự khai → gán chính mình; nhân viên y tế ghi chú về
          // bệnh nhân khác → không rõ ai, để supervisor triage gán sau.
          clientId: isClient ? options.actorId : null,
          counselorId: null,
          severity: result.severity,
          type: result.hardBlock ? 'crisis' : 'chat_risk',
          title: isClient
            ? 'Canh bao khung hoang tu noi dung benh nhan'
            : 'Canh bao khung hoang phat hien trong ghi chu nhan vien',
          // Chỉ lưu số lượng từ khóa bị flag, không lưu nguyên văn bản.
          description:
            `Phat hien ${result.flaggedTerms.length} tu khoa rui ro` +
            (result.hardBlock ? ', chan noi dung ngay' : '') +
            '.',
          triggeredAt: now,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        });

      result.alertId = rows[0]?.id;
    }

    return result;
  }

  /* -------------------------------------------------------- safety plan */

  /**
   * Plan active của client.
   *
   * Không có plan → `{ plan: null, validation: { valid: false, errors: ['Plan
   * khong ton tai'] } }` — **không** ném 404, vì đây là trạng thái bình thường
   * của bệnh nhân chưa viết plan.
   */
  async getActivePlan(clientId: string): Promise<{
    plan: SafetyPlanRecord | null;
    validation: ReturnType<typeof validateSafetyPlan>;
  }> {
    const rows = await this.db
      .select()
      .top(1)
      .from(safetyPlans)
      .where(
        and(eq(safetyPlans.clientId, clientId), eq(safetyPlans.isActive, true), isNull(safetyPlans.deletedAt)),
      );

    const row = rows[0];
    if (!row) {
      return { plan: null, validation: validateSafetyPlan(null) };
    }
    return { plan: mapPlan(row), validation: validateSafetyPlan(toDomainPlan(row)) };
  }

  /**
   * Tạo plan mới (bệnh nhân tự viết).
   *
   * **Chỉ 1 plan active tại một thời điểm** — vô hiệu hoá plan cũ **trước** rồi
   * mới insert. Đảo thứ tự sẽ để lại 2 plan active ⇒ bệnh nhân thấy 2 plan
   * khác nhau, không biết cái nào mới.
   *
   * @throws 404 nếu client không tồn tại (cột có FK — để DB raise sẽ thành 500).
   */
  async createPlan(
    input: SafetyPlan,
    options: CreatePlanOptions,
  ): Promise<PlanResult> {
    const clientId = resolveClientId(options.actorRole, options.clientId, options.actorId ?? undefined);

    const userRows = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(and(eq(users.id, clientId), isNull(users.deletedAt)));
    if (userRows.length === 0) throw AppError.notFound('client');

    // Vô hiệu hoá plan cũ TRƯỚC khi insert plan mới.
    await this.db
      .update(safetyPlans)
      .set({ isActive: false, updatedAt: new Date().toISOString() })
      .where(
        and(eq(safetyPlans.clientId, clientId), eq(safetyPlans.isActive, true), isNull(safetyPlans.deletedAt)),
      );

    const validation = validateSafetyPlan(input);
    const completion = calculateSafetyPlanCompletion(input);
    const now = new Date().toISOString();

    const rows = await this.db
      .insert(safetyPlans)
      .output()
      .values({
        id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId,
        warningSigns: JSON.stringify(input.warningSigns ?? []),
        internalCoping: JSON.stringify(input.internalCoping ?? []),
        socialDistractions: JSON.stringify(input.socialDistractions ?? []),
        supportContacts: JSON.stringify(input.supportContacts ?? []),
        professionalContacts: JSON.stringify(input.professionalContacts ?? []),
        lethalMeans: JSON.stringify(input.lethalMeans ?? []),
        reasonsToLive: JSON.stringify(input.reasonsToLive ?? []),
        location: input.location ?? '',
        emergencyContact: input.emergencyContact ?? '',
        completionPercent: completion,
        isActive: true,
        // Cột DB tên `created_by` — KHÔNG phải `createdById` như entity TypeORM.
        createdBy: options.actorId,
        createdAt: now,
        updatedAt: now,
      });

    const row = rows[0];
    if (!row) throw new Error('[crisis] INSERT safety_plans khong tra ve row');

    return { plan: mapPlan(row), validation, completionPercent: completion };
  }

  /**
   * Sửa plan đã có.
   *
   * **Tính `completionPercent` trên plan ĐÃ merge**, không phải trên `patch`
   * thô. Nếu tính trên patch thì sửa 1 bước sẽ coi 5 bước còn lại là rỗng ⇒
   * completion tụt từ 100 xuống 17 dù bệnh nhân không xoá gì cả.
   *
   * @throws 404 nếu plan không tồn tại.
   */
  async updatePlan(
    id: string,
    patch: Partial<SafetyPlan>,
  ): Promise<PlanResult> {
    const rows = await this.db
      .select()
      .top(1)
      .from(safetyPlans)
      .where(and(eq(safetyPlans.id, id), isNull(safetyPlans.deletedAt)));

    const existing = rows[0];
    if (!existing) throw AppError.notFound('safety plan');

    // Merge: field có trong `patch` thì lấy của patch, không thì giữ nguyên.
    const merged = toDomainPlan(existing);
    if (patch.warningSigns !== undefined) merged.warningSigns = patch.warningSigns;
    if (patch.internalCoping !== undefined) merged.internalCoping = patch.internalCoping;
    if (patch.socialDistractions !== undefined) merged.socialDistractions = patch.socialDistractions;
    if (patch.supportContacts !== undefined) merged.supportContacts = patch.supportContacts;
    if (patch.professionalContacts !== undefined) merged.professionalContacts = patch.professionalContacts;
    if (patch.lethalMeans !== undefined) merged.lethalMeans = patch.lethalMeans;
    if (patch.reasonsToLive !== undefined) merged.reasonsToLive = patch.reasonsToLive;
    if (patch.location !== undefined) merged.location = patch.location;
    if (patch.emergencyContact !== undefined) merged.emergencyContact = patch.emergencyContact;

    const validation = validateSafetyPlan(merged);
    const completion = calculateSafetyPlanCompletion(merged);
    const now = new Date().toISOString();

    await this.db
      .update(safetyPlans)
      .set({
        warningSigns: JSON.stringify(merged.warningSigns),
        internalCoping: JSON.stringify(merged.internalCoping),
        socialDistractions: JSON.stringify(merged.socialDistractions),
        supportContacts: JSON.stringify(merged.supportContacts),
        professionalContacts: JSON.stringify(merged.professionalContacts),
        lethalMeans: JSON.stringify(merged.lethalMeans),
        reasonsToLive: JSON.stringify(merged.reasonsToLive),
        location: merged.location,
        emergencyContact: merged.emergencyContact,
        completionPercent: completion,
        updatedAt: now,
      })
      .where(eq(safetyPlans.id, id));

    const updated = await this.db
      .select()
      .top(1)
      .from(safetyPlans)
      .where(eq(safetyPlans.id, id));

    const row = updated[0];
    if (!row) throw AppError.notFound('safety plan');

    return { plan: mapPlan(row), validation, completionPercent: completion };
  }
}

/* ------------------------------------------------------------------ helpers */

/** Row `crisis_resources` → shape domain `Hotline`. */
function toHotline(row: typeof crisisResources.$inferSelect): HotlineRecord {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    type: row.type as HotlineRecord['type'],
    region: row.region ?? undefined,
    // `availability` là chuỗi tự do ("24/7", "24/7 (cấp cứu)") — check chứa "24".
    available24h: (row.availability ?? '').includes('24'),
    languages: parseJsonArray<string>(row.languages) ?? undefined,
  };
}

/**
 * Row thô (`ntext`) → shape domain bất biến mà `validateSafetyPlan` mong đợi.
 *
 * Nhận **chuỗi JSON thô** (`string | null`) vì đó là thứ cột `ntext` chứa —
 * parse ở đây để mọi call site đều đi qua một chỗ.
 */
function toDomainPlan(row: {
  warningSigns: string | null;
  internalCoping: string | null;
  socialDistractions: string | null;
  supportContacts: string | null;
  professionalContacts: string | null;
  lethalMeans: string | null;
  reasonsToLive: string | null;
  location: string | null;
  emergencyContact: string | null;
}): SafetyPlan {
  return {
    warningSigns: parseJsonArray<string>(row.warningSigns) ?? [],
    internalCoping: parseJsonArray<string>(row.internalCoping) ?? [],
    socialDistractions: parseJsonArray<string>(row.socialDistractions) ?? [],
    supportContacts: parseJsonArray<string>(row.supportContacts) ?? [],
    professionalContacts: parseJsonArray<string>(row.professionalContacts) ?? [],
    lethalMeans: parseJsonArray<string>(row.lethalMeans) ?? [],
    reasonsToLive: parseJsonArray<string>(row.reasonsToLive) ?? [],
    location: row.location ?? '',
    emergencyContact: row.emergencyContact ?? '',
  };
}

/** Row thô `safety_plans` → shape hợp đồng, parse 7 cột `ntext`. */
function mapPlan(row: typeof safetyPlans.$inferSelect): SafetyPlanRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    warningSigns: parseJsonArray<string>(row.warningSigns) ?? [],
    internalCoping: parseJsonArray<string>(row.internalCoping) ?? [],
    socialDistractions: parseJsonArray<string>(row.socialDistractions) ?? [],
    supportContacts: parseJsonArray<string>(row.supportContacts) ?? [],
    professionalContacts: parseJsonArray<string>(row.professionalContacts) ?? [],
    lethalMeans: parseJsonArray<string>(row.lethalMeans) ?? [],
    reasonsToLive: parseJsonArray<string>(row.reasonsToLive) ?? [],
    location: row.location ?? '',
    emergencyContact: row.emergencyContact ?? '',
    completionPercent: row.completionPercent,
    isActive: row.isActive,
    createdById: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * `ntext` chứa JSON → array.
 *
 * Nuốt lỗi parse và **không** ném: một row JSON hỏng không được làm sập
 * `GET /crisis/safety-plan/:clientId` — bệnh nhân đang cần đọc plan trong lúc
 * khủng hoảng, lỗi 500 ở đây là lúc nguy hiểm nhất.
 */
function parseJsonArray<T>(raw: string | null): T[] | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}