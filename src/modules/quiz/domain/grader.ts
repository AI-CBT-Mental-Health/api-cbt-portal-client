/**
 * Quiz grader — cham diem cho 14 loai cau hoi.
 *
 * Port 1-1 tu `cbt-portal-client/src/features/quiz/domain/quizGrader.js`
 * va `matchingAnswer.js` de backend va frontend cham cung mot ket qua.
 * Pure module: KHONG import TypeORM/Express.
 *
 * Cau tu danh giá (flashcard, likert, wheel) luon coi la dung — benh nhan
 * tu cham diem, dung cho bai tap phong nga benh nhan trong CBT.
 */

import { MEMORY_MATCHED, memoryCardIdOf, rightIdOf } from './matchingAnswer.js';

/** Cau hoi doc tu DB — payload theo tung loai nam trong `payload` simple-json. */
export interface QuizQuestionLike {
  id: string;
  type: string;
  points?: number;
  explanation?: string | null;
  payload?: Record<string, unknown> | null;
}

export type UserAnswers = Record<string, unknown>;

export interface PerQuestionResult {
  id: string;
  type: string;
  isCorrect: boolean;
  earned: number;
  points: number;
  userAnswer: unknown;
  correctAnswer: unknown;
  explanation: string | null;
}

export interface GradeResult {
  score: number;
  total: number;
  percent: number;
  perQuestion: PerQuestionResult[];
  passed: boolean;
}

function payloadOf(q: QuizQuestionLike): Record<string, unknown> {
  return q.payload ?? {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Ep dap cua nguoi dung ve chuoi de so sanh.
 *
 * Cau hoi den tu DB nen gia tri co the la bat ky. `String(value)` tren object
 * tra `"[object Object]"` — cau tra loi sai van duoc chuyen thanh chuoi roi
 * cham sai ma khong bao gi, khoang cach bi chan do co chu dung hon mot dau
 * thong bao. Chi nhan scalar, con lai tra chuoi rong de bi cham sai ro rang.
 */
function asAnswerText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  return '';
}

/**
 * Loai cau hoi, chi chap nhan chuoi.
 *
 * Gia tri sai khong duoc ep bang `String()`: `"[object Object]"` se tra
 * `checkByType[...]` la `undefined` va cau bi cham sai. Tra chuoi rong de
 * `checkByType['']` — cung undefined — nhung la do sai ro rang.
 */
function asQuestionType(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Tap hop so sanh — hoat dong cho ca Set so voi array/multi. */
function sameSet(expected: readonly string[], actual: readonly string[]): boolean {
  if (expected.length !== actual.length) return false;
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  for (const v of expectedSet) if (!actualSet.has(v)) return false;
  return true;
}

const checkByType: Record<string, (q: QuizQuestionLike, ans: unknown) => boolean> = {
  mcq: (q, ans) => ans === payloadOf(q).correctOptionId,

  multi: (q, ans) =>
    Array.isArray(ans) && sameSet(asStringArray(payloadOf(q).correctOptionIds), ans as string[]),

  truefalse: (q, ans) => ans === payloadOf(q).correct,

  matching: (q, ans) => {
    const answer = asRecord(ans);
    const pairs = Array.isArray(payloadOf(q).pairs)
      ? (payloadOf(q).pairs as Array<{ id: string }>)
      : [];
    // Player ghi mapping[leftId] = rightId; rightId = `${pair.id}::right`.
    return pairs.every((pair) => answer[pair.id] === rightIdOf(pair));
  },

  fillblank: (q, ans) => {
    const answer = asRecord(ans);
    const blanks = Array.isArray(payloadOf(q).blanks)
      ? (payloadOf(q).blanks as Array<{
          id: string;
          caseSensitive?: boolean;
          correctAnswers: string[];
        }>)
      : [];
    return blanks.every((blank) => {
      const userText = asAnswerText(answer[blank.id]);
      if (!userText) return false;
      const accepted = blank.caseSensitive
        ? blank.correctAnswers
        : blank.correctAnswers.map((a) => a.toLowerCase());
      const test = blank.caseSensitive ? userText : userText.toLowerCase();
      return accepted.includes(test);
    });
  },

  ordering: (q, ans) => {
    const correctOrder = asStringArray(payloadOf(q).correctOrder);
    return Array.isArray(ans) && sameSequence(correctOrder, ans as string[]);
  },

  wordbank: (q, ans) => {
    const correctSequence = asStringArray(payloadOf(q).correctSequence);
    return Array.isArray(ans) && sameSequence(correctSequence, ans as string[]);
  },

  // Tu danh gia.
  flashcard: () => true,
  likert: () => true,
  wheel: () => true,

  hotspot: (q, ans) =>
    Array.isArray(ans) && sameSet(asStringArray(payloadOf(q).correctHotspotIds), ans as string[]),

  // Audio/video co the wrap cau con: { answerType, answer }.
  audio: (q, ans) => checkEmbedded(q, ans),
  video: (q, ans) => checkEmbedded(q, ans),

  memory: (q, ans) => {
    const answer = asRecord(ans);
    const pairs = Array.isArray(payloadOf(q).pairs)
      ? (payloadOf(q).pairs as Array<{ id: string }>)
      : [];
    return pairs.every(
      (pair) =>
        answer[memoryCardIdOf(pair, 'FIRST')] === MEMORY_MATCHED &&
        answer[memoryCardIdOf(pair, 'SECOND')] === MEMORY_MATCHED,
    );
  },
};

function sameSequence(expected: readonly string[], actual: readonly string[]): boolean {
  if (expected.length !== actual.length) return false;
  return expected.every((value, index) => value === actual[index]);
}

/** Cau audio/video: neu co dap an lon thi cham theo loai ben trong. */
function checkEmbedded(q: QuizQuestionLike, ans: unknown): boolean {
  const payload = payloadOf(q);
  if (!payload.answer) return true;
  const nested = { ...q, type: asQuestionType(payload.answerType) || 'mcq', payload: asRecord(payload.answer) };
  const checker = checkByType[nested.type];
  return checker ? checker(nested, ans) : false;
}

const correctByType: Record<string, (q: QuizQuestionLike) => unknown> = {
  mcq: (q) => {
    const payload = payloadOf(q);
    const options = Array.isArray(payload.options) ? (payload.options as Array<{ id: string }>) : [];
    return options.find((o) => o.id === payload.correctOptionId) ?? null;
  },
  multi: (q) => {
    const payload = payloadOf(q);
    const options = Array.isArray(payload.options) ? (payload.options as Array<{ id: string }>) : [];
    const correctIds = asStringArray(payload.correctOptionIds);
    return options.filter((o) => correctIds.includes(o.id));
  },
  truefalse: (q) => payloadOf(q).correct,
  matching: (q) => {
    const pairs = Array.isArray(payloadOf(q).pairs)
      ? (payloadOf(q).pairs as Array<{ left: string; right: string }>)
      : [];
    return pairs.map((p) => ({ left: p.left, right: p.right }));
  },
  fillblank: (q) => {
    const blanks = Array.isArray(payloadOf(q).blanks)
      ? (payloadOf(q).blanks as Array<{ correctAnswers: string[] }>)
      : [];
    return blanks.map((b) => b.correctAnswers[0]);
  },
  ordering: (q) => {
    const items = Array.isArray(payloadOf(q).items) ? (payloadOf(q).items as Array<{ text: string }>) : [];
    return items.map((i) => i.text);
  },
  wordbank: (q) => payloadOf(q).correctSequence,
  flashcard: (q) => ({ front: payloadOf(q).front, back: payloadOf(q).back }),
  hotspot: (q) => {
    const payload = payloadOf(q);
    const hotspots = Array.isArray(payload.hotspots) ? (payload.hotspots as unknown[]) : [];
    const correctIds = asStringArray(payload.correctHotspotIds);
    return hotspots.filter((h) => correctIds.includes(asRecord(h).id as string));
  },
  likert: (q) => payloadOf(q).scale,
  audio: (q) => embeddedCorrect(q),
  video: (q) => embeddedCorrect(q),
  memory: (q) => payloadOf(q).pairs,
  wheel: (q) => payloadOf(q).segments,
};

function embeddedCorrect(q: QuizQuestionLike): unknown {
  const payload = payloadOf(q);
  if (!payload.answer) return null;
  const nested = { ...q, type: asQuestionType(payload.answerType) || 'mcq', payload: asRecord(payload.answer) };
  return correctByType[nested.type]?.(nested) ?? null;
}

/** Mot dap an co dung khong? Loai cau chua biet -> false (fail-safe). */
export function checkAnswer(question: QuizQuestionLike, userAnswer: unknown): boolean {
  const checker = checkByType[question.type];
  if (!checker) return false;
  return checker(question, userAnswer);
}

/** Dap an dung de hien thi feedback. */
export function getCorrectAnswer(question: QuizQuestionLike): unknown {
  return correctByType[question.type]?.(question) ?? null;
}

/** Cham ca bai. `answers` la map { [questionId]: userAnswer }. */
export function gradeQuiz(
  questions: readonly QuizQuestionLike[],
  answers: UserAnswers | null | undefined,
  options: { passingScore?: number } = {},
): GradeResult {
  const passingScore = options.passingScore ?? 70;
  let score = 0;
  let total = 0;
  const perQuestion: PerQuestionResult[] = [];

  for (const q of questions) {
    const points = q.points ?? 1;
    total += points;
    const userAnswer = answers?.[q.id];
    const isCorrect = checkAnswer(q, userAnswer);
    const earned = isCorrect ? points : 0;
    score += earned;
    perQuestion.push({
      id: q.id,
      type: q.type,
      isCorrect,
      earned,
      points,
      userAnswer: userAnswer ?? null,
      correctAnswer: getCorrectAnswer(q),
      explanation: q.explanation ?? null,
    });
  }

  const percent = total > 0 ? Math.round((score / total) * 100) : 0;

  return { score, total, percent, perQuestion, passed: percent >= passingScore };
}
