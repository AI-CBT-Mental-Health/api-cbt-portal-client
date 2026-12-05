/**
 * Treatment service — curricula, sessions, enrollments.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Năm hành vi của TypeORM phải viết tay:
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `@DeleteDateColumn` tự thêm `deleted_at IS NULL` | `isNull(deletedAt)` **tường minh** ở mọi query đọc |
 * | `relations: { sessions: true }` | 2 query: curriculum + `curriculum_sessions` theo `curriculumId` (`IN` + map) |
 * | `relations: { client: true }` (enrollment) | `innerJoin(users)` để lấy `fullName` — nhưng **không** dùng `.top()` sau join |
 * | `simple-json` (`targetSpecialty`, `techniques`, `objectives`, `agenda`, `populationSuitability`) | `ntext` → `JSON.stringify` khi ghi, `parseJsonArray()` khi đọc |
 * | `softDelete()` | UPDATE `deleted_at` — **không** xoá hẳn (dữ liệu đã gán cho bệnh nhân) |
 *
 * ## Vì sao `curriculum_sessions` đọc bằng 2 query thay vì join
 *
 * Driver MSSQL của Drizzle 1.0 RC không expose `.top()`/`.limit()` trên select
 * có `join` (xem `QuizService` — cùng lỗi type). Ngoài ra `sessions` là quan
 * hệ 1-N, join sẽ nhân bản row curriculum theo số buổi. Đọc 2 query rồi
 * ghép trong JS vừa tránh lỗi type vừa rẻ hơn.
 *
 * ## Cache
 *
 * Route giữ nguyên lớp cache (`cachedRead` / `cacheInvalidate`) — service
 * chỉ lo phần truy cận DB. Cache key và TTL không đổi.
 */
import { and, asc, count, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import {
  enrollmentBlocksDeletion,
  sessionProtectsHistory,
} from '../domain/curriculumProtection.js';

import { AppError } from '../../../core/errors/AppError.js';
import { findSystemTemplateReference } from '../domain/referenceTemplate.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { type Db, withTx } from '../../../database/db.js';
import {
  curriculumSessions,
  enrollments,
  handoutSubmissions,
  treatmentCurricula,
  therapySessions,
  users,
} from '../../../database/drizzle/schema.js';
import {
  calculateCurriculumProgress,
  enrollmentProgressPercent,
  enrollmentStatusAfterProgress,
  nextSessionAfter,
  recommendCurricula,
  recommendSessionCount,
  type Curriculum as CurriculumShape,
} from '../domain/curriculum.js';
import {
  parseMaterials,
  serializeMaterials,
  type SessionMaterial,
} from '../domain/sessionContent.js';

/** Row `treatment_curricula` đọc từ DB. */
export type CurriculumRow = typeof treatmentCurricula.$inferSelect;
/** Row `curriculum_sessions` đọc từ DB. */
export type CurriculumSessionRow = typeof curriculumSessions.$inferSelect;
/**
 * Row template trong kho chung.
 *
 * Phase E: template không còn nằm ở bảng riêng mà là dòng `treatment_curricula`
 * có `scope='global'` + `isListing=0` (outline lâm sàng do admin soạn).
 */
export type CurriculumTemplateRow = typeof treatmentCurricula.$inferSelect;
/** Row `enrollments` đọc từ DB. */
export type EnrollmentRow = typeof enrollments.$inferSelect;

/**
 * Curriculum kèm sessions — shape trả về cho client.
 *
 * Các cột JSON (`targetSpecialty`, `populationSuitability`, `techniques`) được
 * parse thành **mảng** trước khi trả về — cột trong DB là `ntext` (chuỗi
 * JSON), nhưng FE gọi `.map()` trực tiếp trên các field này. Trả chuỗi raw
 * làm FE crash (`c.targetSpecialty?.slice(...).map is not a function`).
 */
export interface CurriculumWithSessions extends Record<string, unknown> {
  id: string;
  title: string;
  targetSpecialty: string[];
  populationSuitability: string[];
  techniques: string[];
  outcomes: string[];
  sessions: CurriculumSessionDto[];
}

/** Session trả về cho client — các cột JSON đã parse thành mảng. */
export type CurriculumSessionDto = Omit<
  CurriculumSessionRow,
  'objectives' | 'agenda' | 'materials' | 'moduleIds'
> & {
  moduleIds: string[];
  objectives: string[];
  agenda: string[];
  materials: SessionMaterial[];
};

export class TreatmentService {
  constructor(private readonly db: Db) {}

  /* ------------------------------------------------------------- curricula */

  /**
   * Danh sách curriculum kèm sessions.
   *
   * @param filter.scope - `global` (kho chung) hoặc `personal` (kho riêng của
   *   bác sĩ). Không truyền → trả tất cả (dùng cho admin).
   * @param filter.mine - chỉ curriculum do counselor đang đăng nhập soạn.
   * @param filter.counselorId - lọc theo tác giả (ghi đè `mine` nếu có).
   * @param filter.limit - `take` của TypeORM → `.top(limit)`.
   * @param filter.listing - `true` chỉ lấy chương trình giảng dạy landing (marketing),
   *   `false` (mặc định) chỉ lấy outline lâm sàng.
   */
  async listCurricula(filter: {
    mine: boolean;
    counselorId?: string;
    actorId: string;
    limit: number;
    page?: number;
    search?: string;
    severity?: string;
    length?: string;
    scope?: 'global' | 'personal';
    /**
     * Lọc theo cờ landing (marketing).
     *
     * Mặc định `false` — outline lâm sàng. Chương trình giảng dạy landing (`is_listing=1`)
     * sống chung bảng sau Phase E nhưng KHÔNG phải curriculum lâm sàng: bác sĩ
     * không clone/giao chúng cho bệnh nhân, và admin không muốn thấy chúng xen
     * giữa thư viện template. Landing đọc qua endpoint riêng `/courses`.
     */
    listing?: boolean;
  }): Promise<{ curricula: CurriculumWithSessions[]; total: number }> {
    const conditions = [isNull(treatmentCurricula.deletedAt)];

    if (filter.scope) conditions.push(eq(treatmentCurricula.scope, filter.scope));

    // Mặc định loại chương trình giảng dạy landing — chỉ endpoint landing yêu cầu `listing`.
    conditions.push(eq(treatmentCurricula.isListing, filter.listing ?? false));

    // `mine` và `counselorId` cùng lọc theo `authorCounselorId` — `counselorId`
    // ưu tiên vì cụ thể hơn.
    const authorId = filter.counselorId ?? (filter.mine ? filter.actorId : undefined);
    if (authorId) conditions.push(eq(treatmentCurricula.authorCounselorId, authorId));

    if (filter.search?.trim()) {
      const term = `%${filter.search.trim().replace(/[[\]%_]/g, (char) => `[${char}]`)}%`;
      const search = or(
        like(treatmentCurricula.title, term),
        like(treatmentCurricula.summary, term),
      );
      if (search) conditions.push(search);
    }
    if (filter.length === 'short') conditions.push(sql`${treatmentCurricula.sessionCount} <= 6`);
    if (filter.length === 'long') conditions.push(sql`${treatmentCurricula.sessionCount} > 6`);
    const levels = ['minimal', 'mild', 'moderate', 'moderately-severe', 'severe'];
    const level = levels.indexOf(filter.severity ?? '');
    if (level >= 0) {
      conditions.push(inArray(treatmentCurricula.minSeverity, levels.slice(0, level + 1)));
      conditions.push(inArray(treatmentCurricula.maxSeverity, levels.slice(level)));
    }
    const rows = await this.db
      .select()
      .from(treatmentCurricula)
      .where(and(...conditions))
      .orderBy(asc(treatmentCurricula.createdAt), asc(treatmentCurricula.id))
      .offset(((filter.page ?? 1) - 1) * filter.limit)
      .fetch(filter.limit);

    const [totalRow] = await this.db
      .select({ total: count() })
      .from(treatmentCurricula)
      .where(and(...conditions));
    return { curricula: await this.attachSessions(rows), total: Number(totalRow?.total ?? 0) };
  }

  /** Chi tiết curriculum + enrollment của nó. */
  async getCurriculum(id: string): Promise<{
    curriculum: CurriculumWithSessions;
    enrollments: Array<{
      id: string;
      clientId: string;
      clientName: string | null;
      status: string;
      progress: number;
      startedAt: string | null;
    }>;
  }> {
    const rows = await this.db
      .select()
      .top(1)
      .from(treatmentCurricula)
      .where(and(eq(treatmentCurricula.id, id), isNull(treatmentCurricula.deletedAt)));

    const curriculum = rows[0];
    if (!curriculum) throw AppError.notFound('curriculum');

    const [withSessions] = await this.attachSessions([curriculum]);
    const enrollmentRows = await this.listEnrollmentsByCurriculum(id);

    const appointments = await this.db
      .select()
      .from(therapySessions)
      .where(eq(therapySessions.courseId, id));
    const history = await this.db
      .select()
      .from(enrollments)
      .where(eq(enrollments.curriculumId, id));
    const protectedNumbers = [
      ...new Set(
        appointments
          .filter(
            (row) => sessionProtectsHistory(row) || ['scheduled', 'proposed'].includes(row.status),
          )
          .map((row) => row.sessionNumber)
          .filter((n): n is number => n != null),
      ),
    ];
    return {
      curriculum: {
        ...withSessions!,
        protectedSessionNumbers: protectedNumbers,
        canDelete: !history.some(enrollmentBlocksDeletion),
        sessions: withSessions!.sessions.map((session) => ({
          ...session,
          locked: protectedNumbers.includes(session.number),
        })),
      },
      enrollments: enrollmentRows,
    };
  }

  /**
   * Ranking curriculum theo client.
   *
   * `hasCrisis=true` bị đánh dấu không phù hợp (Provider Guide: cần ổn định
   * trước, Brief CBT không phải là can thiệp khủng hoảng).
   */
  async recommend(input: {
    phq9Score?: number;
    populations: string[];
    specialtyNeeded: string[];
    preferredFormat?: string;
    hasCrisis: boolean;
    limit: number;
  }): Promise<{
    recommendations: Array<{ curriculum: unknown; score: number; validation: unknown }>;
    sessionCount: ReturnType<typeof recommendSessionCount> | null;
  }> {
    const rows = await this.db
      .select()
      .from(treatmentCurricula)
      .where(isNull(treatmentCurricula.deletedAt));

    const withSessions = await this.attachSessions(rows);
    const recommendations = recommendCurricula(
      withSessions.map((c) => toShape(c)),
      {
        phq9Score: input.phq9Score,
        populations: input.populations,
        specialtyNeeded: input.specialtyNeeded,
        preferredFormat: input.preferredFormat,
        hasCrisis: input.hasCrisis,
      },
      input.limit,
    );

    return {
      recommendations: recommendations.map((r) => ({
        curriculum: withSessions.find((c) => c.id === r.curriculum.id) ?? r.curriculum,
        score: r.score,
        validation: r.validation,
      })),
      sessionCount: input.phq9Score != null ? recommendSessionCount(input.phq9Score) : null,
    };
  }

  /**
   * Template curriculum để clone — kho chung.
   *
   * Phase E: template là dòng `treatment_curricula` có `scope='global'` và
   * `isListing=0` (outline lâm sàng của hệ thống CBT).
   */
  async listTemplates(): Promise<CurriculumTemplateRow[]> {
    const templates = await this.db
      .select()
      .from(treatmentCurricula)
      .where(
        and(
          isNull(treatmentCurricula.deletedAt),
          eq(treatmentCurricula.scope, 'global'),
          eq(treatmentCurricula.isListing, false),
        ),
      );
    return templates.map((template) => {
      const reference = template.authorCounselorId ? null : findSystemTemplateReference(template.id);
      if (!reference) return template;
      return {
        ...template,
        title: `${reference.title} (${reference.sessionCount} buổi)`,
        shortTitle: reference.title,
        summary: `Đề cương mẫu tham khảo: ${reference.sourceRef}.`,
        sessionCount: reference.sessionCount,
        source: reference.sourceRef,
      };
    });
  }

  /* -------------------------------------------------------------- sessions */

  /**
   * Buổi tiếp theo cho 1 client đã enroll.
   *
   * Một bài nộp = một buổi đã xong. Dùng curriculum session của bài nộp gần
   * nhất để suy ra số buổi.
   */
  async nextSession(
    curriculumId: string,
    clientId: string,
  ): Promise<{
    nextSession: number;
    reason: string;
    progress: number;
    objectives: string[];
  }> {
    const rows = await this.db
      .select()
      .top(1)
      .from(treatmentCurricula)
      .where(and(eq(treatmentCurricula.id, curriculumId), isNull(treatmentCurricula.deletedAt)));

    const curriculum = rows[0];
    if (!curriculum) throw AppError.notFound('curriculum');

    const [withSessions] = await this.attachSessions([curriculum]);

    const submissions = await this.db
      .select()
      .from(handoutSubmissions)
      .where(and(eq(handoutSubmissions.clientId, clientId), isNull(handoutSubmissions.deletedAt)))
      .orderBy(asc(handoutSubmissions.createdAt));

    const completed = submissions.map((s, index) => ({
      sessionNumber: index + 1,
      status: s.status === 'draft' ? 'draft' : 'submitted',
    }));

    const next = nextSessionAfter(toShape(withSessions!), completed);
    const session = withSessions!.sessions.find((s) => s.number === next.nextSession);

    return {
      ...next,
      progress: calculateCurriculumProgress(toShape(withSessions!), completed),
      objectives: session ? parseJsonArray<string>(session.objectives) : [],
    };
  }

  /* ---------------------------------------------------------------- write */

  /**
   * Tạo curriculum + sessions.
   *
   * Ghi trong `withTx`: curriculum và sessions phải cùng có hoặc cùng không —
   * curriculum không có buổi thì `/next` không xác định được buổi kế tiếp.
   */
  async createCurriculum(params: {
    title: string;
    shortTitle: string | null;
    subtitle: string | null;
    summary: string | null;
    level: string | null;
    durationLabel: string | null;
    outcomes: string[];
    scheduleNote?: string | null;
    recommendations?: string | null;
    testimonials?: string | null;
    facilitatorName?: string | null;
    facilitatorBio?: string | null;
    targetSpecialty: string[];
    minSeverity: string;
    maxSeverity: string;
    populationSuitability: string[];
    sessionDurationMin: number;
    format: string;
    techniques: string[];
    source: string | null;
    sessions: Array<{
      number: number;
      title: string;
      durationMin: number | null;
      moduleIds?: string[];
      objectives: string[];
      agenda: string[];
      lessonPlan?: string | null;
      materials?: SessionMaterial[];
    }>;
    authorCounselorId: string | null;
    /**
     * Kho đích — Phase E.
     *
     * `global` — kho chung do admin soạn (bác sĩ chỉ xem + sao chép).
     * `personal` — kho riêng của bác sĩ (sửa/xoá được).
     *
     * Mặc định `personal` để không vô tình đẩy bản của bác sĩ lên kho chung.
     */
    scope?: 'global' | 'personal';
  }): Promise<CurriculumWithSessions> {
    const id = `cur-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    await withTx(async (tx) => {
      await tx.insert(treatmentCurricula).values({
        id,
        title: params.title,
        shortTitle: params.shortTitle,
        subtitle: params.subtitle,
        summary: params.summary,
        level: params.level,
        durationLabel: params.durationLabel,
        outcomes: JSON.stringify(params.outcomes),
        scheduleNote: params.scheduleNote ?? null,
        recommendations: params.recommendations ?? null,
        testimonials: params.testimonials ?? null,
        facilitatorName: params.facilitatorName ?? null,
        facilitatorBio: params.facilitatorBio ?? null,
        targetSpecialty: JSON.stringify(params.targetSpecialty),
        minSeverity: params.minSeverity,
        maxSeverity: params.maxSeverity,
        populationSuitability: JSON.stringify(params.populationSuitability),
        sessionCount: params.sessions.length,
        sessionDurationMin: params.sessionDurationMin,
        format: params.format,
        techniques: JSON.stringify(params.techniques),
        source: params.source,
        templateId: null,
        authorCounselorId: params.authorCounselorId,
        // Phase E — curriculum do bác sĩ tự soạn nằm ở kho riêng
        // (`scope='personal'`); admin soạn kho chung (`scope='global'`).
        // Không set → DB default `'global'` → bản của bác sĩ sẽ lọt vào kho
        // chung của mọi bác sĩ.
        scope: params.scope ?? 'personal',
        isListing: false,
        createdAt: now,
        updatedAt: now,
      });

      await tx.insert(curriculumSessions).values(
        params.sessions.map((s) => ({
          id: `cs-${id}-${s.number}`,
          curriculumId: id,
          number: s.number,
          title: s.title,
          durationMin: s.durationMin ?? params.sessionDurationMin,
          moduleIds: JSON.stringify(s.moduleIds ?? []),
          objectives: JSON.stringify(s.objectives),
          agenda: JSON.stringify(s.agenda),
          lessonPlan: s.lessonPlan ?? null,
          materials: serializeMaterials(s.materials),
          createdAt: now,
          updatedAt: now,
        })),
      );
    });

    const [curriculum] = await this.attachSessions([await this.requireCurriculumRow(id)]);
    return curriculum!;
  }

  /**
   * Clone curriculum từ kho chung (scope='global') về kho của actor.
   *
   * Phase E: template nằm trong chính bảng `treatment_curricula`, sessions nằm
   * ở bảng `curriculum_sessions` (không còn cột JSON `sessions` như cũ).
   *
   * @param templateId - id curriculum nguồn (`scope='global'`, `is_listing=0`).
   * @param authorCounselorId - tác giả của bản clone.
   * @param scope - kho đích: bác sĩ clone về `'personal'`, admin clone trong
   *   kho chung thì giữ `'global'` (nếu không, bản nhân bản sẽ biến mất khỏi
   *   thư viện admin ngay sau khi tạo).
   */
  async cloneTemplate(
    templateId: string,
    authorCounselorId: string | null,
    scope: 'global' | 'personal' = 'personal',
  ): Promise<{
    curriculum: CurriculumWithSessions;
  }> {
    const rows = await this.db
      .select()
      .top(1)
      .from(treatmentCurricula)
      .where(
        and(
          eq(treatmentCurricula.id, templateId),
          isNull(treatmentCurricula.deletedAt),
          eq(treatmentCurricula.scope, 'global'),
          // Chỉ clone được outline lâm sàng — chương trình giảng dạy landing (marketing)
          // không phải nguồn template cho bác sĩ.
          eq(treatmentCurricula.isListing, false),
        ),
      );

    const storedTemplate = rows[0];
    if (!storedTemplate) throw AppError.notFound('curriculum template');
    const reference = storedTemplate.authorCounselorId
      ? null
      : findSystemTemplateReference(storedTemplate.id);
    const template = reference
      ? {
          ...storedTemplate,
          title: `${reference.title} (${reference.sessionCount} buổi)`,
          shortTitle: reference.title,
          summary: `Đề cương mẫu tham khảo: ${reference.sourceRef}.`,
          sessionCount: reference.sessionCount,
          source: reference.sourceRef,
        }
      : storedTemplate;

    const storedSessions = await this.db
      .select()
      .from(curriculumSessions)
      .where(
        and(eq(curriculumSessions.curriculumId, templateId), isNull(curriculumSessions.deletedAt)),
      )
      .orderBy(asc(curriculumSessions.number));
    const sourceSessions = reference
      ? reference.sessions.map((session) => ({
          number: session.number,
          title: session.title,
          durationMin: template.sessionDurationMin,
          moduleIds: JSON.stringify(session.number === 1 ? ['provider-m04', 'provider-m05', 'provider-m06', 'provider-m07', 'provider-m08'] : session.moduleId ? [session.moduleId] : []),
          objectives: JSON.stringify(session.objectives),
          agenda: JSON.stringify(session.agenda),
          lessonPlan: null,
          materials: JSON.stringify([]),
        }))
      : storedSessions;

    const id = `cur-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    await withTx(async (tx) => {
      await tx.insert(treatmentCurricula).values({
        id,
        title: template.title,
        shortTitle: template.shortTitle,
        summary: template.summary,
        subtitle: template.subtitle,
        level: template.level,
        durationLabel: template.durationLabel,
        outcomes: template.outcomes,
        scheduleNote: template.scheduleNote,
        recommendations: template.recommendations,
        testimonials: template.testimonials,
        facilitatorName: template.facilitatorName,
        facilitatorBio: template.facilitatorBio,
        targetSpecialty: template.targetSpecialty,
        minSeverity: template.minSeverity,
        maxSeverity: template.maxSeverity,
        populationSuitability: template.populationSuitability,
        sessionCount: sourceSessions.length || template.sessionCount,
        sessionDurationMin: template.sessionDurationMin,
        format: template.format,
        techniques: template.techniques,
        source: template.source,
        templateId,
        authorCounselorId,
        // Bản sao của bác sĩ nằm ở kho riêng; admin nhân bản trong kho chung
        // thì giữ `scope='global'` (không thì bản clone biến mất khỏi thư viện).
        scope,
        isListing: false,
        createdAt: now,
        updatedAt: now,
      });

      if (sourceSessions.length > 0) {
        await tx.insert(curriculumSessions).values(
          sourceSessions.map((s, index) => {
            const number = s.number ?? index + 1;
            return {
              id: `cs-${id}-${number}`,
              curriculumId: id,
              number,
              title: s.title,
              durationMin: s.durationMin ?? template.sessionDurationMin,
              moduleIds: s.moduleIds ?? JSON.stringify([]),
              objectives: s.objectives ?? JSON.stringify([]),
              agenda: s.agenda ?? JSON.stringify([]),
              lessonPlan: s.lessonPlan,
              materials: s.materials ?? JSON.stringify([]),
              createdAt: now,
              updatedAt: now,
            };
          }),
        );
      }
    });

    const row = await this.findCurriculumRow(id);
    if (!row) throw AppError.notFound('curriculum');
    const [curriculum] = await this.attachSessions([row]);
    return { curriculum: curriculum! };
  }

  /**
   * Sửa curriculum.
   *
   * Chỉ tác giả được sửa (admin sửa được tất cả). Curriculum seed (không có
   * `authorCounselorId`) là read-only với counselor.
   *
   * `sessions` gửi lên thì **thay thế toàn bộ** danh sách; không gửi thì giữ
   * nguyên.
   */
  async updateCurriculum(
    id: string,
    body: Record<string, unknown>,
    actor: { id: string; role: string },
  ): Promise<CurriculumWithSessions> {
    const existing = await this.findCurriculumRow(id);
    if (!existing) throw AppError.notFound('curriculum');

    if (actor.role !== 'admin' && existing.authorCounselorId !== actor.id) {
      throw AppError.forbidden('Chỉ tác giả chương trình mới được sửa bản này');
    }

    const { sessions, testimonials: _testimonials, ...scalars } = body;

    await this.db.transaction(
      async (tx) => {
        if (Object.keys(scalars).length > 0) {
          await tx
            .update(treatmentCurricula)
            .set({ ...encodeCurriculumFields(scalars), updatedAt: new Date().toISOString() })
            .where(eq(treatmentCurricula.id, id));
        }

        if (sessions !== undefined) {
          const list = sessions as Array<{
            number: number;
            title: string;
            durationMin?: number | null;
            moduleIds?: string[];
            objectives?: string[];
            agenda?: string[];
            lessonPlan?: string | null;
            materials?: SessionMaterial[];
          }>;
          const previous = await tx
            .select()
            .from(curriculumSessions)
            .where(eq(curriculumSessions.curriculumId, id));
          const completed = await tx
            .select()
            .from(therapySessions)
            .where(eq(therapySessions.courseId, id));
          const protectedNumbers = new Set(
            completed
              .filter(
                (row) =>
                  sessionProtectsHistory(row) || ['scheduled', 'proposed'].includes(row.status),
              )
              .map((row) => row.sessionNumber),
          );
          const locked = previous.filter((row) => protectedNumbers.has(row.number));
          for (const old of locked) {
            const next = list.find((item) => item.number === old.number);
            if (
              !next ||
              next.title !== old.title ||
              (next.durationMin ?? existing.sessionDurationMin) !== old.durationMin ||
              JSON.stringify(next.objectives ?? []) !==
                JSON.stringify(parseJsonArray(old.objectives)) ||
              JSON.stringify(next.agenda ?? []) !== JSON.stringify(parseJsonArray(old.agenda)) ||
              (next.moduleIds !== undefined && JSON.stringify(next.moduleIds) !== JSON.stringify(parseJsonArray(old.moduleIds))) ||
              (next.lessonPlan || null) !== (old.lessonPlan || null) ||
              JSON.stringify(
                (next.materials ?? []).map((m) => ({
                  url: m.url,
                  name: m.name,
                  mime: m.mime ?? null,
                  size: m.size ?? null,
                  publicId: m.publicId ?? null,
                  instructions: m.instructions || '',
                })),
              ) !==
                JSON.stringify(
                  parseMaterials(old.materials).map((m) => ({
                    url: m.url,
                    name: m.name,
                    mime: m.mime ?? null,
                    size: m.size ?? null,
                    publicId: m.publicId ?? null,
                    instructions: m.instructions || '',
                  })),
                )
            ) {
              throw AppError.conflict(
                'Không thể xóa, đánh số lại hoặc thay đổi nội dung buổi đã diễn ra hay đang có lịch hẹn. Lịch sử điều trị phải được giữ nguyên.',
              );
            }
          }
          if (
            completed.some(
              (session) =>
                protectedNumbers.has(session.sessionNumber) &&
                session.sessionNumber != null &&
                !list.some((item) => item.number === session.sessionNumber),
            )
          ) {
            throw AppError.validation(
              undefined,
              'Không thể xóa buổi đã hoàn thành hoặc còn lịch hẹn. Vui lòng hủy lịch hẹn trước.',
            );
          }
          // Chỉ xóa bản nháp; giữ nguyên ID, nội dung và timestamp của lịch sử.
          for (const old of previous.filter((row) => !protectedNumbers.has(row.number))) {
            await tx.delete(curriculumSessions).where(eq(curriculumSessions.id, old.id));
          }

          const editable = list.filter((s) => !protectedNumbers.has(s.number));
          if (editable.length > 0) {
            await tx.insert(curriculumSessions).values(
              editable.map((s) => ({
                id: `cs-${id}-${s.number}`,
                curriculumId: id,
                number: s.number,
                title: s.title,
                durationMin: s.durationMin ?? existing.sessionDurationMin,
                moduleIds: JSON.stringify(s.moduleIds ?? parseJsonArray(previous.find((old) => old.number === s.number)?.moduleIds)),
                objectives: JSON.stringify(s.objectives ?? []),
                agenda: JSON.stringify(s.agenda ?? []),
                lessonPlan: s.lessonPlan ?? null,
                materials: serializeMaterials(s.materials),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              })),
            );
          }

          await tx
            .update(treatmentCurricula)
            .set({ sessionCount: list.length, updatedAt: new Date().toISOString() })
            .where(eq(treatmentCurricula.id, id));

          // Recompute against the current outline in the same transaction.
          const participants = await tx.select().from(enrollments)
            .where(and(eq(enrollments.curriculumId, id), isNull(enrollments.deletedAt)));
          const currentNumbers = new Set(list.map((item) => item.number));
          for (const participant of participants) {
            const done = new Set(completed.filter((appointment) =>
              appointment.clientId === participant.clientId &&
              appointment.status === 'completed' && !appointment.deletedAt &&
              appointment.sessionNumber != null && currentNumbers.has(appointment.sessionNumber),
            ).map((appointment) => appointment.sessionNumber)).size;
            const progress = enrollmentProgressPercent(list.length, done);
            await tx.update(enrollments).set({
              progress,
              status: enrollmentStatusAfterProgress(participant.status, progress),
              updatedAt: new Date().toISOString(),
            }).where(eq(enrollments.id, participant.id));
          }
        }
      },
      { isolationLevel: 'serializable' },
    );

    const [curriculum] = await this.attachSessions([await this.requireCurriculumRow(id)]);
    return curriculum!;
  }

  /**
   * Xoá curriculum (soft delete).
   *
   * Dữ liệu đã gán cho bệnh nhân nên không xoá hẳn.
   */
  async softDeleteCurriculum(id: string, actor: { id: string; role: string }): Promise<void> {
    const existing = await this.findCurriculumRow(id);
    if (!existing) throw AppError.notFound('curriculum');

    if (actor.role !== 'admin' && existing.authorCounselorId !== actor.id) {
      throw AppError.forbidden('Chỉ tác giả chương trình mới được xóa bản này');
    }

    await this.db.transaction(
      async (tx) => {
        const history = await tx.select().from(enrollments).where(eq(enrollments.curriculumId, id));
        if (history.some(enrollmentBlocksDeletion)) {
          throw AppError.conflict(
            'Không thể xóa chương trình đang có người tham gia hoặc đã có người hoàn thành. Chỉ xóa khi chưa có người học hoặc tất cả thân chủ đã hủy tham gia.',
          );
        }
        const now = new Date().toISOString();
        await tx
          .update(treatmentCurricula)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(treatmentCurricula.id, id));
      },
      { isolationLevel: 'serializable' },
    );
  }

  /* ----------------------------------------------------------- enrollments */

  /**
   * Kéo bệnh nhân vào curriculum.
   *
   * Idempotent: nếu đã có row enrollment (bất kể `active`/`completed`/
   * `paused`/`dropped`) thì trả về row cũ với status 200 — counselor bấm
   * "Giao" 2 lần liên tiếp không được tạo 2 row trùng.
   */
  async enroll(params: {
    curriculumId: string;
    clientId: string;
    counselorId: string | null;
  }): Promise<{ enrollment: EnrollmentRow; created: boolean }> {
    const clientRows = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(and(eq(users.id, params.clientId), isNull(users.deletedAt)));
    if (clientRows.length === 0) throw AppError.notFound('client');

    const curriculumRows = await this.db
      .select({ id: treatmentCurricula.id })
      .top(1)
      .from(treatmentCurricula)
      .where(
        and(eq(treatmentCurricula.id, params.curriculumId), isNull(treatmentCurricula.deletedAt)),
      );
    if (curriculumRows.length === 0) throw AppError.notFound('curriculum');

    const existing = await this.db
      .select()
      .top(1)
      .from(enrollments)
      .where(
        and(
          eq(enrollments.clientId, params.clientId),
          eq(enrollments.curriculumId, params.curriculumId),
          isNull(enrollments.deletedAt),
        ),
      )
      .orderBy(desc(enrollments.createdAt));

    const found = existing[0];
    if (found) return { enrollment: found, created: false };

    const id = `en-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    await this.db.insert(enrollments).values({
      id,
      clientId: params.clientId,
      curriculumId: params.curriculumId,
      counselorId: params.counselorId,
      status: 'pending',
      progress: 0,
      startedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const rows = await this.db.select().top(1).from(enrollments).where(eq(enrollments.id, id));

    return { enrollment: rows[0] as EnrollmentRow, created: true };
  }

  /** Chỉ client sở hữu lời mời được xác nhận tham gia. */
  async acceptEnrollment(id: string, clientId: string): Promise<EnrollmentRow> {
    const [invitation] = await this.db
      .select()
      .from(enrollments)
      .where(
        and(
          eq(enrollments.id, id),
          eq(enrollments.clientId, clientId),
          isNull(enrollments.deletedAt),
        ),
      );
    if (!invitation) throw AppError.notFound('lời mời tham gia');
    if (invitation.status !== 'pending' && invitation.status !== 'active') {
      throw AppError.conflict('Lời mời không còn khả dụng.');
    }
    if (invitation.status === 'pending') {
      const now = new Date().toISOString();
      await this.db
        .update(enrollments)
        .set({ status: 'active', startedAt: now, updatedAt: now })
        .where(
          and(
            eq(enrollments.id, id),
            eq(enrollments.clientId, clientId),
            eq(enrollments.status, 'pending'),
          ),
        );
    }
    const [result] = await this.db.select().from(enrollments).where(eq(enrollments.id, id));
    return result!;
  }

  /** Enrollment của 1 client. */
  async listEnrollmentsByClient(clientId: string): Promise<EnrollmentRow[]> {
    return this.db
      .select()
      .from(enrollments)
      .where(and(eq(enrollments.clientId, clientId), isNull(enrollments.deletedAt)))
      .orderBy(desc(enrollments.createdAt));
  }

  /**
   * Tính lại `enrollments.progress` sau khi 1 buổi hẹn hoàn thành.
   *
   * Phase E — trước đây `progress` chỉ được set `0` lúc enroll và không bao
   * giờ cập nhật lại, nên bệnh nhân luôn thấy 0% dù đã học xong nhiều buổi.
   *
   * Công thức: `số buổi đã hoàn thành / tổng số buổi của curriculum × 100`.
   * Buổi đếm từ `therapy_sessions` (`status='completed'`) — cùng nguồn với
   * lịch thực tế, khác với `handout_submissions` (bài nộp) vốn không phải
   * mốc "hoàn thành buổi".
   *
   * Khi đạt 100% → chuyển `status` sang `'completed'` (`CK_en_status` cho
   * phép `active` / `completed` / `paused` / `dropped`).
   *
   * @returns số % mới, hoặc `null` nếu không có enrollment tương ứng.
   */
  async recomputeEnrollmentProgress(params: {
    clientId: string;
    curriculumId: string;
  }): Promise<number | null> {
    const enrollmentRows = await this.db
      .select()
      .top(1)
      .from(enrollments)
      .where(
        and(
          eq(enrollments.clientId, params.clientId),
          eq(enrollments.curriculumId, params.curriculumId),
          isNull(enrollments.deletedAt),
        ),
      )
      .orderBy(desc(enrollments.createdAt));

    const enrollment = enrollmentRows[0];
    if (!enrollment) return null;

    // Tổng số buổi của curriculum — ưu tiên số session thực tế trong DB.
    const curriculumRows = await this.db
      .select()
      .top(1)
      .from(treatmentCurricula)
      .where(
        and(eq(treatmentCurricula.id, params.curriculumId), isNull(treatmentCurricula.deletedAt)),
      );
    const curriculum = curriculumRows[0];
    if (!curriculum) return null;

    const sessionRows = await this.db
      .select({ id: curriculumSessions.id, number: curriculumSessions.number })
      .from(curriculumSessions)
      .where(
        and(
          eq(curriculumSessions.curriculumId, params.curriculumId),
          isNull(curriculumSessions.deletedAt),
        ),
      );
    const total = sessionRows.length || curriculum.sessionCount || 1;

    const completedRows = await this.db
      .select({ id: therapySessions.id, sessionNumber: therapySessions.sessionNumber })
      .from(therapySessions)
      .where(
        and(
          eq(therapySessions.clientId, params.clientId),
          eq(therapySessions.courseId, params.curriculumId),
          eq(therapySessions.status, 'completed'),
          isNull(therapySessions.deletedAt),
        ),
      );
    const currentNumbers = new Set(sessionRows.map((row) => row.number));
    const completed = new Set(
      completedRows.map((row) => row.sessionNumber).filter((number) =>
        number != null && currentNumbers.has(number),
      ),
    ).size;

    const progress = enrollmentProgressPercent(total, completed);
    const now = new Date().toISOString();

    await this.db
      .update(enrollments)
      .set({
        progress,
        // Đạt 100% → đánh dấu hoàn thành. Ngược lại giữ `active` (trừ khi
        // bác sĩ đã chủ động `paused` / `dropped` thì không tự đổi).
        status: enrollmentStatusAfterProgress(enrollment.status, progress),
        updatedAt: now,
      })
      .where(and(eq(enrollments.id, enrollment.id), eq(enrollments.status, enrollment.status)));

    return progress;
  }

  /* ---------------------------------------------------------------- private */

  /** Curriculum row (chưa xoá). */
  private async findCurriculumRow(id: string): Promise<CurriculumRow | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(treatmentCurricula)
      .where(and(eq(treatmentCurricula.id, id), isNull(treatmentCurricula.deletedAt)));
    return rows[0] ?? null;
  }

  /**
   * Curriculum row (chưa xoá) — ném 404 nếu không có.
   *
   * Dùng sau khi ghi: row vừa `insert` chắc chắn tồn tại, nhưng nếu có
   * trigger/constraint nào đó xoá nó thì phải trả 404 chứ không trả `null` cho
   * route (route sẽ crash khi đọc `.sessions`).
   */
  private async requireCurriculumRow(id: string): Promise<CurriculumRow> {
    const row = await this.findCurriculumRow(id);
    if (!row) throw AppError.notFound('curriculum');
    return row;
  }

  /**
   * Gắn sessions cho danh sách curriculum.
   *
   * 2 query thay vì join: driver MSSQL không cho `.top()` sau join, và join 1-N
   * sẽ nhân bản row curriculum.
   *
   * Các cột JSON (`targetSpecialty`, `populationSuitability`, `techniques`) được
   * parse thành mảng **ở đây** — đây là điểm duy nhất mọi curriculum đi qua,
   * nên mọi endpoint trả về đều có shape nhất quán (FE gọi `.map()` trực tiếp
   * trên các field này).
   */
  private async attachSessions(rows: CurriculumRow[]): Promise<CurriculumWithSessions[]> {
    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    const sessions = await this.db
      .select()
      .from(curriculumSessions)
      .where(
        and(inArray(curriculumSessions.curriculumId, ids), isNull(curriculumSessions.deletedAt)),
      )
      .orderBy(asc(curriculumSessions.number));

    const appointments = await this.db
      .select()
      .from(therapySessions)
      .where(inArray(therapySessions.courseId, ids));
    const protectedByCurriculum = new Map<string, Set<number>>();
    for (const appointment of appointments) {
      if (appointment.courseId && appointment.sessionNumber != null &&
          (sessionProtectsHistory(appointment) || ['scheduled', 'proposed'].includes(appointment.status))) {
        const numbers = protectedByCurriculum.get(appointment.courseId) ?? new Set<number>();
        numbers.add(appointment.sessionNumber);
        protectedByCurriculum.set(appointment.courseId, numbers);
      }
    }

    const byCurriculum = new Map<string, CurriculumSessionRow[]>();
    for (const s of sessions) {
      const list = byCurriculum.get(s.curriculumId) ?? [];
      list.push(s);
      byCurriculum.set(s.curriculumId, list);
    }

    return rows.map((r) => ({
      ...r,
      targetSpecialty: parseJsonArray<string>(r.targetSpecialty),
      populationSuitability: parseJsonArray<string>(r.populationSuitability),
      techniques: parseJsonArray<string>(r.techniques),
      outcomes: parseJsonArray<string>(r.outcomes),
      protectedSessionNumbers: [...(protectedByCurriculum.get(r.id) ?? [])],
      sessions: (byCurriculum.get(r.id) ?? []).map((s) => ({
        ...s,
        locked: protectedByCurriculum.get(r.id)?.has(s.number) ?? false,
        moduleIds: parseJsonArray<string>(s.moduleIds),
        objectives: parseJsonArray<string>(s.objectives),
        agenda: parseJsonArray<string>(s.agenda),
        materials: parseMaterials(s.materials),
      })),
    }));
  }

  /** Enrollment của curriculum, kèm tên client. */
  private async listEnrollmentsByCurriculum(curriculumId: string): Promise<
    Array<{
      id: string;
      clientId: string;
      clientName: string | null;
      status: string;
      progress: number;
      startedAt: string | null;
    }>
  > {
    // Tách 2 query: select có `join` thì không dùng được `.top()`.
    const rows = await this.db
      .select()
      .from(enrollments)
      .where(and(eq(enrollments.curriculumId, curriculumId), isNull(enrollments.deletedAt)));

    const clientIds = [...new Set(rows.map((e) => e.clientId))];
    const nameRows =
      clientIds.length > 0
        ? await this.db
            .select({
              id: users.id,
              nickname: users.nickname,
              uniqueCode: users.uniqueCode,
            })
            .from(users)
            .where(inArray(users.id, clientIds))
        : [];
    // Tên hiển thị cho bác sĩ: `Biệt danh (@mã)` — không bao giờ tên pháp lý.
    const nameById = new Map(
      nameRows.map((u) => [u.id, formatDisplayIdentity(u.nickname, u.uniqueCode)]),
    );

    return rows.map((e) => ({
      id: e.id,
      clientId: e.clientId,
      clientName: nameById.get(e.clientId) ?? null,
      status: e.status,
      progress: e.progress,
      startedAt: e.startedAt,
    }));
  }
}

/* ------------------------------------------------------------------ helpers */

/**
 * Row curriculum → shape mà `domain/curriculum.ts` mong đợi.
 *
 * `targetSpecialty`/`populationSuitability` đã được parse thành mảng ở
 * `attachSessions` → `parseJsonArray` nhận cả mảng lẫn chuỗi nên gọi lại ở
 * đây vẫn đúng (idempotent).
 */
function toShape(c: CurriculumWithSessions): CurriculumShape {
  return {
    id: c.id,
    minSeverity: c.minSeverity as string,
    maxSeverity: c.maxSeverity as string,
    populationSuitability: parseJsonArray<string>(c.populationSuitability),
    targetSpecialty: parseJsonArray<string>(c.targetSpecialty),
    format: c.format as string,
    sessionCount: c.sessionCount as number,
    sessions: (c.sessions ?? []).map((s) => ({
      number: s.number,
      title: s.title,
      durationMin: s.durationMin ?? undefined,
      objectives: parseJsonArray<string>(s.objectives),
    })),
  };
}

/**
 * `ntext` chứa JSON array → array.
 *
 * Chấp nhận cả 2 dạng: chuỗi JSON (raw từ DB) và mảng đã parse (khi đi qua
 * `attachSessions` đã ép sẵn). Nhờ vậy gọi lần 2 không làm mất dữ liệu.
 *
 * Nuốt lỗi parse: dữ liệu JSON hỏng không được làm sập endpoint danh sách
 * curriculum — phần còn lại vẫn dùng được.
 */
export function parseJsonArray<T>(raw: string | T[] | null | undefined): T[] {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Serialize các cột `ntext` của curriculum trước khi ghi.
 *
 * `simple-json` của TypeORM tự làm bước này; Drizzle ghi thẳng nên nếu bỏ qua
 * sẽ lưu chuỗi `"a,b"` (do `String(array)`) thay vì JSON hợp lệ.
 */
function encodeCurriculumFields(fields: Record<string, unknown>): Record<string, unknown> {
  const out = { ...fields };
  for (const col of [
    'targetSpecialty',
    'populationSuitability',
    'techniques',
    'outcomes',
  ] as const) {
    const value = out[col];
    if (value === undefined || value === null) continue;
    out[col] = JSON.stringify(value);
  }
  return out;
}
