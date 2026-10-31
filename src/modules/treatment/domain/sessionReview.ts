/**
 * Session review — lịch "học lại bài cũ" dựa trên FSRS (thư viện `ts-fsrs`).
 *
 * Mỗi cặp (client, buổi học) là một thẻ FSRS. Sau khi client ôn và tự đánh giá
 * mức nhớ (`again`/`hard`/`good`/`easy`), FSRS tính hạn ôn tiếp theo theo đường
 * cong quên — buổi dễ quên được nhắc sớm, buổi đã thuộc được giãn ra.
 *
 * Pure module: không truy cập DB. Thẻ lưu dạng JSON nên có cặp
 * `serializeCard` / `deserializeCard` (ts-fsrs yêu cầu trường ngày là `Date`).
 */
import { DefaultScheduler, Rating } from 'ts-fsrs';

export const REVIEW_GRADES = ['again', 'hard', 'good', 'easy'] as const;
export type ReviewGrade = (typeof REVIEW_GRADES)[number];

const GRADE_TO_RATING = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const;

/** Tỷ lệ nhớ mục tiêu — 90% là mặc định khuyến nghị của FSRS. */
const DESIRED_RETENTION = 0.9;
/** Trần khoảng cách ôn (ngày) — chương trình CBT ngắn hạn, không cần giãn quá xa. */
const MAXIMUM_INTERVAL_DAYS = 180;

// Chốt tường minh FSRS-7: `ReturnType` của hàm generic sẽ suy ra theo ràng buộc, không theo mặc định.
type Scheduler = Awaited<ReturnType<typeof DefaultScheduler<'FSRS-7'>>>;
export type ReviewCard = ReturnType<Scheduler['newCard']>;

let schedulerPromise: Promise<Scheduler> | null = null;

/** Scheduler dùng chung — khởi tạo một lần (DefaultScheduler là async). */
function getScheduler(): Promise<Scheduler> {
  schedulerPromise ??= DefaultScheduler<'FSRS-7'>({
    version: 'FSRS-7',
    desiredRetention: DESIRED_RETENTION,
    maximumInterval: MAXIMUM_INTERVAL_DAYS,
    // Tắt fuzz để lịch ôn xác định (dễ test, client thấy ổn định).
    enableFuzz: false,
  });
  return schedulerPromise;
}

export async function createReviewCard(now: Date): Promise<ReviewCard> {
  const scheduler = await getScheduler();
  return scheduler.newCard({ now });
}

/** Ghi nhận một lần ôn → thẻ mới (không mutate thẻ cũ). */
export async function applyReview(
  card: ReviewCard,
  grade: ReviewGrade,
  now: Date,
): Promise<ReviewCard> {
  const scheduler = await getScheduler();
  return scheduler.review({ card, grade: GRADE_TO_RATING[grade], now }).card;
}

/** Xác suất client còn nhớ bài tại `now` (0..1). Thẻ chưa ôn lần nào → 0. */
export async function retrievability(card: ReviewCard, now: Date): Promise<number> {
  if (!card.lastReviewAt) return 0;
  const scheduler = await getScheduler();
  const elapsed = Math.max(0, scheduler.chrono.difference(card.lastReviewAt, now));
  return scheduler.model.forgettingCurve(card, elapsed);
}

export function serializeCard(card: ReviewCard): string {
  return JSON.stringify(card);
}

/** JSON (từ DB) → thẻ FSRS; dữ liệu hỏng → `null` để caller tạo thẻ mới. */
export function deserializeCard(raw: string | null | undefined): ReviewCard | null {
  if (!raw) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const dueAt = toDate(parsed.dueAt);
  if (!dueAt) return null;
  const lastReviewAt = parsed.lastReviewAt == null ? null : toDate(parsed.lastReviewAt);
  if (parsed.lastReviewAt != null && !lastReviewAt) return null;

  return { ...parsed, dueAt, lastReviewAt } as ReviewCard;
}

function toDate(value: unknown): Date | null {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
