/**
 * Session review — lịch ôn tập "học lại bài cũ" dựa trên FSRS (ts-fsrs).
 *
 * Thẻ được lưu JSON trong DB, nên phải round-trip được qua `JSON.stringify`
 * (ts-fsrs yêu cầu trường ngày là `Date`, chuỗi ISO sẽ bị từ chối).
 */
import { describe, expect, it } from 'vitest';

import {
  REVIEW_GRADES,
  applyReview,
  createReviewCard,
  deserializeCard,
  retrievability,
  serializeCard,
} from '../../../src/modules/treatment/domain/sessionReview.js';

const day = (n: number): Date => new Date(Date.UTC(2026, 0, 1 + n));

describe('createReviewCard', () => {
  it('thẻ mới có hạn ôn = thời điểm tạo, chưa ôn lần nào', async () => {
    const card = await createReviewCard(day(0));
    expect(card.reps).toBe(0);
    expect(card.dueAt.toISOString()).toBe(day(0).toISOString());
    expect(card.lastReviewAt).toBeNull();
  });
});

describe('applyReview', () => {
  it('"Nhớ" (good) đẩy hạn ôn ra tương lai', async () => {
    const card = await createReviewCard(day(0));
    const next = await applyReview(card, 'good', day(0));
    expect(next.reps).toBe(1);
    expect(next.dueAt.getTime()).toBeGreaterThan(day(0).getTime());
  });

  it('"Rất dễ" giãn xa hơn "Khó nhớ"', async () => {
    const card = await createReviewCard(day(0));
    const easy = await applyReview(card, 'easy', day(0));
    const hard = await applyReview(card, 'hard', day(0));
    expect(easy.dueAt.getTime()).toBeGreaterThan(hard.dueAt.getTime());
  });

  it('"Quên rồi" sau khi đã thuộc → tăng lapses, hạn ôn gần hơn', async () => {
    const first = await applyReview(await createReviewCard(day(0)), 'good', day(0));
    const second = await applyReview(first, 'good', first.dueAt);
    const forgot = await applyReview(second, 'again', second.dueAt);
    expect(forgot.lapses).toBe(1);
    const goodAgain = await applyReview(second, 'good', second.dueAt);
    expect(forgot.dueAt.getTime()).toBeLessThan(goodAgain.dueAt.getTime());
  });

  it('không mutate thẻ đầu vào', async () => {
    const card = await createReviewCard(day(0));
    const snapshot = JSON.stringify(card);
    await applyReview(card, 'good', day(0));
    expect(JSON.stringify(card)).toBe(snapshot);
  });

  it('REVIEW_GRADES gồm đủ 4 mức', () => {
    expect(REVIEW_GRADES).toEqual(['again', 'hard', 'good', 'easy']);
  });
});

describe('serializeCard / deserializeCard', () => {
  it('round-trip qua JSON rồi vẫn ôn tiếp được', async () => {
    const card = await applyReview(await createReviewCard(day(0)), 'good', day(0));
    const restored = deserializeCard(serializeCard(card));
    expect(restored).not.toBeNull();
    const next = await applyReview(restored!, 'good', restored!.dueAt);
    expect(next.reps).toBe(2);
  });

  it('JSON hỏng → null', () => {
    expect(deserializeCard('{broken')).toBeNull();
    expect(deserializeCard(null)).toBeNull();
    expect(deserializeCard('{"dueAt":"not-a-date"}')).toBeNull();
  });
});

describe('retrievability', () => {
  it('thẻ chưa ôn → 0', async () => {
    expect(await retrievability(await createReviewCard(day(0)), day(5))).toBe(0);
  });

  it('giảm dần theo thời gian (đường cong quên)', async () => {
    const card = await applyReview(await createReviewCard(day(0)), 'good', day(0));
    const soon = await retrievability(card, day(1));
    const later = await retrievability(card, day(30));
    expect(soon).toBeGreaterThan(later);
    expect(soon).toBeLessThanOrEqual(1);
    expect(later).toBeGreaterThan(0);
  });
});
