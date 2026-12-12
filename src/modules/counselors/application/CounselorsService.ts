/**
 * Counselors service — đọc/ghi hồ sơ tham vấn viên bằng Drizzle.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Bốn hành vi của TypeORM phải viết tay:
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `@DeleteDateColumn` tự thêm `deleted_at IS NULL` | `isNull(deletedAt)` **tường minh** ở mọi query đọc |
 * | `find({ relations: { user: true } })` | `innerJoin(users)` — lấy `fullName`/`avatar`/`email`/`phone` trong cùng câu |
 * | `simple-json` (`specialty`, `languages`, `certifications`, `education`, `populationSuitability`, `treatmentModalities`, `sessionFormats`) | `ntext` → `JSON.stringify` khi ghi, `parseCounselorJson()` khi đọc |
 * | `dataSource.transaction()` (PATCH ghi 2 bảng) | `withTx()` của `db.ts` |
 *
 * ## Vì sao `recommend-curricula` nằm ở đây
 *
 * Bản TypeORM đọc thẳng `getRepository('treatment_curricula')` với
 * `relations: { sessions: true }` rồi đẩy vào `recommendCurricula()` (pure fn).
 * Hàm đó thuộc domain `treatment` nên ta **tái dùng nguyên văn** thay vì
 * viết lại — nhưng phần đọc DB nằm ở service này vì route `counselors` và
 * route `curricula` là 2 entry khác nhau.
 *
 * ## Ghi chú MSSQL
 *
 * Driver `node-mssql` của Drizzle 1.0 RC **không** cho `.top()` sau
 * `innerJoin` (xem `DashboardService` — cùng lỗi type). Các query có join ở
 * đây vì vậy không dùng `.top()`; `counselor_profiles.user_id` có UNIQUE
 * (`UQ_b9b371ffdc488d632a0f46f9f34`) nên tối đa 1 row — không cần `TOP 1`.
 */
import { and, asc, count, eq, inArray, isNull, like, or } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { type Db, withTx } from '../../../database/db.js';
import {
  clientProfiles,
  connectionRequests,
  counselorProfiles,
  curriculumSessions,
  treatmentCurricula,
  users,
} from '../../../database/drizzle/schema.js';

/** Row `counselor_profiles` đọc từ DB (cột `ntext` vẫn là chuỗi JSON thô). */
export type CounselorProfileRow = typeof counselorProfiles.$inferSelect;

/**
 * Hồ sơ counselor đã join `users` + đã parse các cột `ntext`.
 *
 * Đây là shape mà route `toPublicCounselor()` dùng — giữ đúng tên field như
 * entity TypeORM để phần mask identity (`identityMask.ts`) không phải đổi.
 */
export interface CounselorView {
  /** Id mà FE dùng trong URL `/counselors/:id` và trong `assignedCounselorId`. */
  id: string;
  /** `counselor_profiles.id` — để client nào cần ghi van DB vẫn có. */
  profileId: string;
  userId: string;
  fullName: string;
  /** Biệt danh — tên hiển thị duy nhất cho client. */
  nickname: string;
  /** Mã định danh toàn cục — phân biệt hai bác sĩ trùng biệt danh. */
  uniqueCode: string;
  /** Tên hiển thị dựng sẵn: `Biệt danh (@mã)`. */
  displayName: string;
  email: string;
  avatar: string | null;
  phone: string | null;
  title: string | null;
  specialty: string[];
  rating: number;
  totalSessions: number;
  pricePerSession: number;
  experienceYears: number;
  bio: string | null;
  approach: string | null;
  languages: string[];
  certifications: string[];
  /** Chuỗi ISO — `datetime2` khai báo `mode: 'string'` nên driver trả sẵn ISO. */
  nextAvailableAt: string | null;
  education: unknown[];
  populationSuitability: string[];
  crisisCompetent: boolean;
  maxSeverity: string | null;
  treatmentModalities: string[];
  sessionFormats: string[];
  location: string | null;
  responseTime: string | null;
  courseCount: number;
  /** Tệp minh chứng bằng cấp / chứng chỉ đã tải lên Cloudinary. */
  credentialDocuments: CounselorCredentialDocument[];
  /** Mẫu lịch rảnh hằng tuần do tham vấn viên tự khai. */
  weeklyAvailability: WeeklyAvailabilitySlot[];
}

/**
 * 1 slot trong mẫu lịch rảnh hằng tuần.
 *
 * `weekday` theo `Date.getDay()` (0 = Chủ nhật), `startMinute` tính từ 00:00.
 */
export interface WeeklyAvailabilitySlot {
  weekday: number;
  startMinute: number;
  durationMin: number;
}

/** 1 tệp minh chứng đính kèm hồ sơ (khớp item của `<FileUpload>`). */
export interface CounselorCredentialDocument {
  id: string;
  name: string;
  url: string;
  publicId: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
}

/**
 * Cột `ntext` của `counselor_profiles` chứa JSON array.
 *
 * Nuốt lỗi parse: hồ sơ hỏng 1 người không được làm sập endpoint danh sách
 * counselor (`GET /counselors` phục vụ cả trang marketing).
 */
export function parseCounselorJson<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** Các cột `ntext` của hồ sơ — luôn serialize trước khi ghi. */
const JSON_COLUMNS = [
  'specialty',
  'languages',
  'certifications',
  'education',
  'populationSuitability',
  'treatmentModalities',
  'sessionFormats',
  'credentialDocuments',
  'weeklyAvailability',
] as const;

/** Serialize các cột `ntext` của hồ sơ trước khi ghi. */
function encodeProfileJson(patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...patch };
  for (const col of JSON_COLUMNS) {
    const value = out[col];
    if (value === undefined) continue;
    out[col] = JSON.stringify(value);
  }
  return out;
}

/** Loại `undefined` khỏi patch — `UPDATE` chỉ ghi đúng cột có thật. */
function definedOnly(patch: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}

/** Cột hồ sơ + 4 cột `users` mà shape public cần — dùng cho cả 2 query đọc. */
const PROFILE_COLUMNS = {
  id: counselorProfiles.id,
  createdAt: counselorProfiles.createdAt,
  updatedAt: counselorProfiles.updatedAt,
  deletedAt: counselorProfiles.deletedAt,
  userId: counselorProfiles.userId,
  title: counselorProfiles.title,
  specialty: counselorProfiles.specialty,
  rating: counselorProfiles.rating,
  totalSessions: counselorProfiles.totalSessions,
  pricePerSession: counselorProfiles.pricePerSession,
  experienceYears: counselorProfiles.experienceYears,
  bio: counselorProfiles.bio,
  approach: counselorProfiles.approach,
  languages: counselorProfiles.languages,
  certifications: counselorProfiles.certifications,
  nextAvailableAt: counselorProfiles.nextAvailableAt,
  education: counselorProfiles.education,
  populationSuitability: counselorProfiles.populationSuitability,
  crisisCompetent: counselorProfiles.crisisCompetent,
  maxSeverity: counselorProfiles.maxSeverity,
  treatmentModalities: counselorProfiles.treatmentModalities,
  sessionFormats: counselorProfiles.sessionFormats,
  location: counselorProfiles.location,
  responseTime: counselorProfiles.responseTime,
  courseCount: counselorProfiles.courseCount,
  credentialDocuments: counselorProfiles.credentialDocuments,
  weeklyAvailability: counselorProfiles.weeklyAvailability,
  userFullName: users.fullName,
  userNickname: users.nickname,
  userUniqueCode: users.uniqueCode,
  userEmail: users.email,
  userPhone: users.phone,
  userAvatar: users.avatar,
} as const;

/** Row hồ sơ + user (chưa parse JSON) → view dùng cho route. */
type RawProfileRow = {
  id: string;
  userId: string;
  rating: number;
  totalSessions: number;
  pricePerSession: number;
  experienceYears: number;
  crisisCompetent: boolean;
  courseCount: number;
  title: string | null;
  specialty: string | null;
  bio: string | null;
  approach: string | null;
  languages: string | null;
  certifications: string | null;
  nextAvailableAt: string | null;
  education: string | null;
  populationSuitability: string | null;
  maxSeverity: string | null;
  treatmentModalities: string | null;
  sessionFormats: string | null;
  location: string | null;
  responseTime: string | null;
  credentialDocuments: string | null;
  weeklyAvailability: string | null;
  userFullName: string;
  userNickname: string;
  userUniqueCode: string;
  userEmail: string;
  userPhone: string | null;
  userAvatar: string | null;
};

/** Row thô → view đã parse JSON (nhất quán với entity `simple-json` cũ). */
function toView(row: RawProfileRow): CounselorView {
  return {
    id: row.userId,
    profileId: row.id,
    userId: row.userId,
    fullName: row.userFullName,
    nickname: row.userNickname,
    uniqueCode: row.userUniqueCode,
    displayName: formatDisplayIdentity(row.userNickname, row.userUniqueCode),
    email: row.userEmail,
    avatar: row.userAvatar,
    phone: row.userPhone,
    title: row.title,
    specialty: parseCounselorJson<string>(row.specialty),
    rating: Number(row.rating),
    totalSessions: row.totalSessions,
    pricePerSession: row.pricePerSession,
    experienceYears: row.experienceYears,
    bio: row.bio,
    approach: row.approach,
    languages: parseCounselorJson<string>(row.languages),
    certifications: parseCounselorJson<string>(row.certifications),
    nextAvailableAt: row.nextAvailableAt,
    education: parseCounselorJson<unknown>(row.education),
    populationSuitability: parseCounselorJson<string>(row.populationSuitability),
    crisisCompetent: row.crisisCompetent,
    maxSeverity: row.maxSeverity,
    treatmentModalities: parseCounselorJson<string>(row.treatmentModalities),
    sessionFormats: parseCounselorJson<string>(row.sessionFormats),
    location: row.location,
    responseTime: row.responseTime,
    courseCount: row.courseCount,
    credentialDocuments: parseCounselorJson<CounselorCredentialDocument>(
      row.credentialDocuments,
    ),
    weeklyAvailability: parseCounselorJson<WeeklyAvailabilitySlot>(row.weeklyAvailability),
  };
}

export class CounselorsService {
  constructor(private readonly db: Db) {}

  /* ------------------------------------------------------------------ read */

  /**
   * Danh sách counselor chưa soft-delete, kèm thông tin `users`.
   *
   * `@DeleteDateColumn` của TypeORM tự lọc `deleted_at IS NULL`; bản `users`
   * được join theo `users.id` (không lọc soft-delete) — khớp hành vi cũ.
   */
  async listProfilesPage({
    page,
    limit,
    search,
    crisis,
    severity,
  }: {
    page: number;
    limit: number;
    search?: string;
    crisis?: boolean;
    severity?: string;
  }): Promise<{
    counselors: CounselorView[];
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
  }> {
    const pattern = search?.trim() ? `%${search.trim()}%` : undefined;
    const where = and(
      isNull(counselorProfiles.deletedAt),
      isNull(users.deletedAt),
      pattern
        ? or(
            like(users.fullName, pattern),
            like(users.nickname, pattern),
            like(users.uniqueCode, pattern),
          )
        : undefined,
      crisis === undefined ? undefined : eq(counselorProfiles.crisisCompetent, crisis),
      severity ? eq(counselorProfiles.maxSeverity, severity) : undefined,
    );
    const [rows, totals] = await Promise.all([
      this.db
        .select(PROFILE_COLUMNS)
        .from(counselorProfiles)
        .innerJoin(users, eq(users.id, counselorProfiles.userId))
        .where(where)
        .orderBy(asc(counselorProfiles.id))
        .offset((page - 1) * limit)
        .fetch(limit),
      this.db
        .select({ total: count() })
        .from(counselorProfiles)
        .innerJoin(users, eq(users.id, counselorProfiles.userId))
        .where(where),
    ]);
    const total = Number(totals[0]?.total ?? 0);
    return {
      counselors: rows.map((row) => toView(row as unknown as RawProfileRow)),
      total,
      page,
      limit,
      hasMore: page * limit < total,
    };
  }

  async listProfiles(): Promise<CounselorView[]> {
    const rows = await this.db
      .select(PROFILE_COLUMNS)
      .from(counselorProfiles)
      .innerJoin(users, eq(users.id, counselorProfiles.userId))
      .where(isNull(counselorProfiles.deletedAt));

    return rows.map((r) => toView(r as unknown as RawProfileRow));
  }

  /**
   * Tra 1 hồ sơ theo `userId` (khoá mà FE dùng trong URL), fallback sang
   * `counselor_profiles.id`.
   *
   * Bản TypeORM thử `findOne({ where: { userId } })` trước rồi mới thử
   * `{ id }` — gộp thành 1 `OR` trả về cùng kết quả vì 2 khoá đều UNIQUE.
   */
  async findByUserOrProfileId(key: string): Promise<CounselorView | undefined> {
    const rows = await this.db
      .select(PROFILE_COLUMNS)
      .from(counselorProfiles)
      .innerJoin(users, eq(users.id, counselorProfiles.userId))
      .where(
        and(
          isNull(counselorProfiles.deletedAt),
          or(eq(counselorProfiles.userId, key), eq(counselorProfiles.id, key)),
        ),
      );
    return rows[0] ? toView(rows[0]) : undefined;
  }

  /** Hồ sơ theo `userId` — dùng cho PATCH/DELETE (không cần join `users`). */
  async findProfileRowByUserId(userId: string): Promise<CounselorProfileRow | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(counselorProfiles)
      .where(and(eq(counselorProfiles.userId, userId), isNull(counselorProfiles.deletedAt)));
    return rows[0];
  }

  /* ------------------------------------------------------- declined filter */

  /**
   * Counselor mà client đã từ chối (`connection_requests.status = 'declined'`).
   *
   * Bản TypeORM dùng `SELECT DISTINCT cr.counselor_id`; `selectDistinct` của
   * Drizzle tương đương và trả về cùng tập id.
   *
   * Lưu ý: `connection_requests` **không** có `deleted_at` nên không lọc
   * soft-delete (khớp hành vi cũ).
   */
  async listDeclinedCounselorIds(clientId: string): Promise<string[]> {
    if (!clientId) return [];

    const rows = await this.db
      .selectDistinct({ counselorId: connectionRequests.counselorId })
      .from(connectionRequests)
      .where(
        and(eq(connectionRequests.clientId, clientId), eq(connectionRequests.status, 'declined')),
      );

    return rows.map((r) => r.counselorId);
  }

  /* --------------------------------------------------------- access scope */

  /**
   * Bảo đảm người xem được phép xem dữ liệu của `targetClientId`.
   *
   * - `client`: chỉ chính mình (route đã ép `targetClientId = viewerId`).
   * - `therapist`: chỉ client được giám sát viên gán cho mình.
   * - `supervisor` / `admin`: mọi client.
   *
   * Ném 404 thay vì 403 để không lộ sự tồn tại của client ngoài phạm vi.
   */
  async assertTargetClientInScope(input: {
    targetClientId: string;
    viewerId: string;
    viewerRole: string;
  }): Promise<void> {
    const { targetClientId, viewerId, viewerRole } = input;
    if (viewerRole === 'client') {
      if (targetClientId !== viewerId) throw AppError.notFound('client');
      return;
    }
    if (viewerRole !== 'therapist' && viewerRole !== 'supervisor' && viewerRole !== 'admin') {
      throw AppError.forbidden();
    }

    const rows = await this.db
      .select({ assignedCounselorId: clientProfiles.assignedCounselorId })
      .top(1)
      .from(clientProfiles)
      .where(and(eq(clientProfiles.userId, targetClientId), isNull(clientProfiles.deletedAt)));
    const profile = rows[0];
    if (!profile) throw AppError.notFound('client');

    // Supervisor/admin giám sát toàn bộ; therapist chỉ client đã được gán.
    if (viewerRole === 'therapist' && profile.assignedCounselorId !== viewerId) {
      throw AppError.notFound('client');
    }
  }

  /* ---------------------------------------------------- curriculum matching */

  /**
   * Curriculum kèm sessions — nguồn cho `recommend-curricula`.
   *
   * 2 query thay vì join: `sessions` là quan hệ 1-N nên join sẽ nhân bản row
   * curriculum theo số buổi. Cả 2 bảng đều lọc soft-delete (TypeORM tự
   * thêm `deleted_at IS NULL` khi load relation).
   *
   * Shape trả về **giữ nguyên** như entity cũ: `targetSpecialty`/
   * `populationSuitability`/`techniques` đã parse thành array, `sessions` là
   * mảng object có `objectives`/`agenda` đã parse.
   *
   * Phase E — chỉ lấy outline lâm sàng (`is_listing=0`). Chương trình giảng dạy landing
   * (`is_listing=1`) là chương trình marketing, không phải curriculum để giao
   * cho bệnh nhân — không được gợi ý trong `recommend-curricula`.
   */
  async listCurriculaWithSessions(): Promise<Record<string, unknown>[]> {
    const curricula = await this.db
      .select()
      .from(treatmentCurricula)
      .where(and(isNull(treatmentCurricula.deletedAt), eq(treatmentCurricula.isListing, false)));

    if (curricula.length === 0) return [];

    const ids = curricula.map((c) => c.id);
    const sessions = await this.db
      .select()
      .from(curriculumSessions)
      .where(
        and(inArray(curriculumSessions.curriculumId, ids), isNull(curriculumSessions.deletedAt)),
      )
      .orderBy(asc(curriculumSessions.number));

    const byCurriculum = new Map<string, typeof sessions>();
    for (const s of sessions) {
      const list = byCurriculum.get(s.curriculumId) ?? [];
      list.push(s);
      byCurriculum.set(s.curriculumId, list);
    }

    return curricula.map((c) => ({
      ...c,
      targetSpecialty: parseCounselorJson<string>(c.targetSpecialty),
      populationSuitability: parseCounselorJson<string>(c.populationSuitability),
      techniques: parseCounselorJson<string>(c.techniques),
      sessions: (byCurriculum.get(c.id) ?? []).map((s) => ({
        ...s,
        objectives: parseCounselorJson<string>(s.objectives),
        agenda: parseCounselorJson<string>(s.agenda),
      })),
    }));
  }

  /* ----------------------------------------------------------------- write */

  /**
   * Cập nhật hồ sơ + `users` trong **1 transaction**.
   *
   * `fullName`/`email` nằm trên `users`, phần còn lại trên `counselor_profiles`
   * — ghi lệch transaction sẽ để lại hồ sơ nửa cũ nửa mới.
   *
   * @param input.targetUserId - khoá mà FE gửi trong URL (luôn là `userId`).
   * @param input.profilePatch - ghi vào `counselor_profiles` (đã validate ở route).
   * @param input.userPatch - ghi vào `users` (`fullName`, `email`).
   */
  async updateProfile(input: {
    targetUserId: string;
    profilePatch: Record<string, unknown>;
    userPatch: Record<string, unknown>;
  }): Promise<{ profileId: string; userId: string }> {
    const target = await this.findProfileRowByUserId(input.targetUserId);
    if (!target) throw AppError.notFound('counselor');

    const userPatch = definedOnly(input.userPatch);
    const profilePatch = definedOnly(input.profilePatch);

    if (Object.keys(userPatch).length === 0 && Object.keys(profilePatch).length === 0) {
      throw AppError.validation({}, 'Không có trường nào để cập nhật');
    }

    const now = new Date().toISOString();

    await withTx(async (tx) => {
      if (Object.keys(userPatch).length > 0) {
        await tx
          .update(users)
          .set({ ...userPatch, updatedAt: now })
          .where(eq(users.id, target.userId));
      }
      if (Object.keys(profilePatch).length > 0) {
        await tx
          .update(counselorProfiles)
          .set({ ...encodeProfileJson(profilePatch), updatedAt: now })
          .where(eq(counselorProfiles.id, target.id));
      }
    });

    return { profileId: target.id, userId: target.userId };
  }

  /**
   * Soft-delete hồ sơ — `UPDATE deleted_at`, **không** `DELETE`.
   *
   * Bản TypeORM gọi `softDelete()` rồi ném 404 nếu `affected = 0`. Ở đây dùng
   * `.output()` để lấy row sau update: rỗng ⇒ đã bị xoá trước đó ⇒ 404.
   *
   * @param key - `userId` trước (khớp `findOneBy({ userId })`), fallback `id`.
   */
  async softDeleteByKey(key: string): Promise<{ profileId: string; userId: string }> {
    const byUser = await this.findProfileRowByUserId(key);
    const target =
      byUser ??
      (
        await this.db
          .select()
          .top(1)
          .from(counselorProfiles)
          .where(and(eq(counselorProfiles.id, key), isNull(counselorProfiles.deletedAt)))
      )[0];

    if (!target) throw AppError.notFound('counselor');

    const now = new Date().toISOString();
    const rows = await this.db
      .update(counselorProfiles)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(counselorProfiles.id, target.id), isNull(counselorProfiles.deletedAt)))
      .output();

    if (rows.length === 0) throw AppError.notFound('counselor');

    return { profileId: target.id, userId: target.userId };
  }

  /** Tên `users` theo id — dùng khi route cần map id → tên. */
  async listUserNamesByIds(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(inArray(users.id, ids));
    return new Map(rows.map((u) => [u.id, u.fullName]));
  }
}
