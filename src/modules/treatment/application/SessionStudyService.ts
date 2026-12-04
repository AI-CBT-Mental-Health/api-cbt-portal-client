/**
 * Session study — client học từ giáo trình và ôn lại bài cũ.
 *
 * Tách khỏi `TreatmentService` (đã dài) vì đây là một use-case riêng:
 * - đọc giáo án + tài liệu của một buổi (kiểm tra enrollment),
 * - ghi nhận mức nhớ và lên lịch ôn tập bằng FSRS (`domain/sessionReview.ts`).
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import {
  curriculumSessions,
  enrollments,
  sessionReviews,
} from '../../../database/drizzle/schema.js';
import { parseMaterials, type SessionMaterial } from '../domain/sessionContent.js';
import {
  applyReview,
  createReviewCard,
  deserializeCard,
  retrievability,
  serializeCard,
  type ReviewGrade,
} from '../domain/sessionReview.js';

export interface SessionStudyContent {
  curriculumId: string;
  number: number;
  title: string;
  durationMin: number | null;
  moduleIds: string[];
  objectives: string[];
  agenda: string[];
  lessonPlan: string | null;
  materials: SessionMaterial[];
}

export interface SessionReviewStatus {
  sessionNumber: number;
  reps: number;
  lapses: number;
  lastGrade: string | null;
  /** ISO — hạn ôn kế tiếp. */
  dueAt: string;
  /** Xác suất còn nhớ (0..1) tại thời điểm truy vấn. */
  retrievability: number;
  isDue: boolean;
}

export class SessionStudyService {
  constructor(private readonly db: Db) {}

  /** Client phải có enrollment (chưa xoá, không `dropped`) mới được học. */
  async assertClientEnrolled(
    clientId: string,
    curriculumId: string,
    readOnly = false,
  ): Promise<void> {
    const rows = await this.db
      .select({ status: enrollments.status })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.clientId, clientId),
          eq(enrollments.curriculumId, curriculumId),
          isNull(enrollments.deletedAt),
        ),
      );
    if (
      !rows.some((r) =>
        ['active', 'completed', 'paused', ...(readOnly ? ['dropped'] : [])].includes(r.status),
      )
    ) {
      throw AppError.forbidden('Bạn chưa được giao chương trình này');
    }
  }

  async getStudyContent(curriculumId: string, sessionNumber: number): Promise<SessionStudyContent> {
    const session = await this.requireSession(curriculumId, sessionNumber);
    return {
      curriculumId,
      number: session.number,
      title: session.title,
      durationMin: session.durationMin,
      moduleIds: parseStringArray(session.moduleIds),
      objectives: parseStringArray(session.objectives),
      agenda: parseStringArray(session.agenda),
      lessonPlan: session.lessonPlan,
      materials: parseMaterials(session.materials),
    };
  }

  /** Lịch ôn của client trong một curriculum (chỉ các buổi đã từng ôn). */
  async listReviews(
    clientId: string,
    curriculumId: string,
    now: Date = new Date(),
  ): Promise<SessionReviewStatus[]> {
    const rows = await this.db
      .select()
      .from(sessionReviews)
      .where(
        and(eq(sessionReviews.clientId, clientId), eq(sessionReviews.curriculumId, curriculumId)),
      )
      .orderBy(asc(sessionReviews.sessionNumber));

    const out: SessionReviewStatus[] = [];
    for (const row of rows) {
      const card = deserializeCard(row.card);
      if (!card) continue; // thẻ hỏng: bỏ qua, lần ôn kế tiếp sẽ tạo lại
      out.push({
        sessionNumber: row.sessionNumber,
        reps: row.reps,
        lapses: row.lapses,
        lastGrade: row.lastGrade,
        dueAt: card.dueAt.toISOString(),
        retrievability: await retrievability(card, now),
        isDue: card.dueAt.getTime() <= now.getTime(),
      });
    }
    return out;
  }

  /** Ghi nhận một lần ôn và trả trạng thái mới của buổi đó. */
  async submitReview(params: {
    clientId: string;
    curriculumId: string;
    sessionNumber: number;
    grade: ReviewGrade;
    now?: Date;
  }): Promise<SessionReviewStatus> {
    const now = params.now ?? new Date();
    await this.requireSession(params.curriculumId, params.sessionNumber);

    const existing = (
      await this.db
        .select()
        .top(1)
        .from(sessionReviews)
        .where(
          and(
            eq(sessionReviews.clientId, params.clientId),
            eq(sessionReviews.curriculumId, params.curriculumId),
            eq(sessionReviews.sessionNumber, params.sessionNumber),
          ),
        )
    )[0];

    const current = deserializeCard(existing?.card) ?? (await createReviewCard(now));
    const next = await applyReview(current, params.grade, now);
    const nowIso = now.toISOString();
    const values = {
      card: serializeCard(next),
      dueAt: next.dueAt.toISOString(),
      lastReviewAt: nowIso,
      reps: next.reps,
      lapses: next.lapses,
      lastGrade: params.grade,
      updatedAt: nowIso,
    };

    if (existing) {
      await this.db.update(sessionReviews).set(values).where(eq(sessionReviews.id, existing.id));
    } else {
      await this.db.insert(sessionReviews).values({
        id: `sr-${randomUUID()}`,
        clientId: params.clientId,
        curriculumId: params.curriculumId,
        sessionNumber: params.sessionNumber,
        createdAt: nowIso,
        ...values,
      });
    }

    return {
      sessionNumber: params.sessionNumber,
      reps: next.reps,
      lapses: next.lapses,
      lastGrade: params.grade,
      dueAt: next.dueAt.toISOString(),
      retrievability: await retrievability(next, now),
      isDue: next.dueAt.getTime() <= now.getTime(),
    };
  }

  private async requireSession(curriculumId: string, sessionNumber: number) {
    const rows = await this.db
      .select()
      .top(1)
      .from(curriculumSessions)
      .where(
        and(
          eq(curriculumSessions.curriculumId, curriculumId),
          eq(curriculumSessions.number, sessionNumber),
          isNull(curriculumSessions.deletedAt),
        ),
      );
    const session = rows[0];
    if (!session) throw AppError.notFound('session');
    return session;
  }
}

function parseStringArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
