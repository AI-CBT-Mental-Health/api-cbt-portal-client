import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import { enrollments, users } from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { canReviewEnrollment } from '../domain/curriculumProtection.js';

export class CurriculumFeedbackService {
  constructor(private readonly db: Db) {}

  async list(
    curriculumId: string,
    clientId?: string,
  ): Promise<{
    reviews: Array<{
      id: string;
      rating: number | null;
      comment: string | null;
      reviewedAt: string | null;
      therapistName: string;
      authorName: string;
    }>;
    eligible: boolean;
    myReview: { rating: number | null; comment: string | null } | null;
  }> {
    const rows = await this.db
      .select()
      .from(enrollments)
      .where(eq(enrollments.curriculumId, curriculumId))
      .orderBy(desc(enrollments.reviewedAt));
    const mine = rows.find((row) => row.clientId === clientId && !row.deletedAt);
    const feedback = rows.filter(
      (row) => row.reviewRating != null && row.reviewedAt && canReviewEnrollment(row),
    );
    const reviews = await Promise.all(
      feedback.map(async (row) => {
        const [therapist] = await this.db
          .select({ nickname: users.nickname })
          .from(users)
          .where(eq(users.id, row.counselorId!));
        return {
          id: row.id,
          rating: row.reviewRating,
          comment: row.reviewComment,
          reviewedAt: row.reviewedAt,
          therapistName: therapist?.nickname || 'Người phụ trách',
          authorName: 'Thân chủ đã hoàn thành chương trình',
        };
      }),
    );
    return {
      reviews,
      eligible: !!mine && canReviewEnrollment(mine),
      myReview: mine?.reviewedAt
        ? { rating: mine.reviewRating, comment: mine.reviewComment }
        : null,
    };
  }

  async submit(
    curriculumId: string,
    clientId: string,
    rating: number,
    comment: string,
  ): Promise<void> {
    if (
      !Number.isInteger(rating) ||
      rating < 1 ||
      rating > 5 ||
      !comment.trim() ||
      comment.trim().length > 2000
    )
      throw AppError.validation({}, 'Đánh giá cần từ 1 đến 5 sao và cảm nhận từ 1 đến 2000 ký tự.');
    return this.db.transaction(
      async (tx) => {
        const [row] = await tx
          .select()
          .from(enrollments)
          .where(
            and(
              eq(enrollments.curriculumId, curriculumId),
              eq(enrollments.clientId, clientId),
              isNull(enrollments.deletedAt),
            ),
          );
        if (!row || !canReviewEnrollment(row))
          throw AppError.forbidden(
            'Chỉ thân chủ hoàn thành 100% chương trình mới được đánh giá người phụ trách.',
          );
        await tx
          .update(enrollments)
          .set({
            reviewRating: rating,
            reviewComment: comment.trim(),
            reviewedAt: new Date().toISOString(),
          })
          .where(eq(enrollments.id, row.id));
      },
      { isolationLevel: 'serializable' },
    );
  }
}
