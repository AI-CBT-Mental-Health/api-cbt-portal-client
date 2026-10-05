/**
 * Quiz grader — 14 loai cau, phai khop CHINH XAC frontend.
 *
 * Diem canh bao khi sua:
 * - `matching` / `memory` phai dung hau to `::right` / `-1`,`-2` neu khong
 *   grader BE se luon tra sai so voi FE.
 * - `flashcard` / `likert` / `wheel` la cau TU DANH GIA -> luon dung.
 * - Loai cau la -> false (fail-safe), khong bao gio "cho qua".
 */
import { describe, expect, it } from 'vitest';
import {
  checkAnswer,
  getCorrectAnswer,
  gradeQuiz,
  type QuizQuestionLike,
} from '../../src/modules/quiz/domain/grader.js';
import { memoryCardIdOf, rightIdOf } from '../../src/modules/quiz/domain/matchingAnswer.js';

const q = (id: string, type: string, payload: Record<string, unknown> = {}, extra = {}): QuizQuestionLike => ({
  id,
  type,
  payload,
  points: 1,
  ...extra,
});

describe('checkAnswer — mcq / truefalse', () => {
  const mcq = q('q1', 'mcq', { correctOptionId: 'b' });

  it('chon dung -> true', () => {
    expect(checkAnswer(mcq, 'b')).toBe(true);
  });

  it('chon sai -> false', () => {
    expect(checkAnswer(mcq, 'a')).toBe(false);
  });

  it('khong chon -> false', () => {
    expect(checkAnswer(mcq, undefined)).toBe(false);
  });

  it('truefalse dung -> true, sai -> false', () => {
    const tf = q('q2', 'truefalse', { correct: true });
    expect(checkAnswer(tf, true)).toBe(true);
    expect(checkAnswer(tf, false)).toBe(false);
  });
});

describe('checkAnswer — multi (hop so sanh)', () => {
  const multi = q('q1', 'multi', { correctOptionIds: ['a', 'c'] });

  it('chon dung tap -> true', () => {
    expect(checkAnswer(multi, ['a', 'c'])).toBe(true);
  });

  it('thu tu khong quan trong -> true', () => {
    expect(checkAnswer(multi, ['c', 'a'])).toBe(true);
  });

  it('thieu mot dap an -> false', () => {
    expect(checkAnswer(multi, ['a'])).toBe(false);
  });

  it('thua dap an -> false', () => {
    expect(checkAnswer(multi, ['a', 'b', 'c'])).toBe(false);
  });

  it('khong phai mang -> false', () => {
    expect(checkAnswer(multi, 'a,c')).toBe(false);
  });
});

describe('checkAnswer — matching (bat buoc hau to ::right)', () => {
  const matching = q('q1', 'matching', {
    pairs: [
      { id: 'p1', left: 'A', right: 'B' },
      { id: 'p2', left: 'C', right: 'D' },
    ],
  });

  it('mapping dung theo rightIdOf -> true', () => {
    expect(checkAnswer(matching, { p1: rightIdOf({ id: 'p1' }), p2: rightIdOf({ id: 'p2' }) })).toBe(true);
  });

  it('mapping sai -> false', () => {
    expect(checkAnswer(matching, { p1: 'p2::right', p2: 'p1::right' })).toBe(false);
  });

  it('mapping THIEU mot cap -> false', () => {
    expect(checkAnswer(matching, { p1: 'p1::right' })).toBe(false);
  });

  it('mapping rong -> false (khong de vacuous-truth)', () => {
    expect(checkAnswer(matching, {})).toBe(false);
  });

  it('mapping ghi id trung (khong hau to) -> false — bat bug noi mapping', () => {
    // Neu player ghi mapping[left] = rightPair.id thi mapping luon "dung".
    expect(checkAnswer(matching, { p1: 'p1', p2: 'p2' })).toBe(false);
  });
});

describe('checkAnswer — fillblank', () => {
  const fill = q('q1', 'fillblank', {
    blanks: [
      { id: 'b1', correctAnswers: ['CBT', 'nhận thức'] },
      { id: 'b2', correctAnswers: ['ABC'] },
    ],
  });

  it('dien dung -> true', () => {
    expect(checkAnswer(fill, { b1: 'CBT', b2: 'ABC' })).toBe(true);
  });

  it('khong phan biet hoa/thuong mac dinh', () => {
    expect(checkAnswer(fill, { b1: 'cbt', b2: 'abc' })).toBe(true);
  });

  it('dung mot trong nhieu dap an chap nhan', () => {
    expect(checkAnswer(fill, { b1: 'nhận thức', b2: 'ABC' })).toBe(true);
  });

  it('co khoang trang thua van chấp nhận', () => {
    expect(checkAnswer(fill, { b1: '  CBT  ', b2: 'ABC' })).toBe(true);
  });

  it('de trong -> false', () => {
    expect(checkAnswer(fill, { b1: 'CBT', b2: '' })).toBe(false);
  });

  it('thieu mot cho -> false', () => {
    expect(checkAnswer(fill, { b1: 'CBT' })).toBe(false);
  });

  it('caseSensitive=true -> phan biet hoa/thuong', () => {
    const strict = q('q2', 'fillblank', {
      blanks: [{ id: 'b1', caseSensitive: true, correctAnswers: ['CBT'] }],
    });
    expect(checkAnswer(strict, { b1: 'CBT' })).toBe(true);
    expect(checkAnswer(strict, { b1: 'cbt' })).toBe(false);
  });
});

describe('checkAnswer — ordering / wordbank (thu tu quan trong)', () => {
  const ordering = q('q1', 'ordering', { correctOrder: ['a', 'b', 'c'] });

  it('dung thu tu -> true', () => {
    expect(checkAnswer(ordering, ['a', 'b', 'c'])).toBe(true);
  });

  it('sai thu tu -> false', () => {
    expect(checkAnswer(ordering, ['b', 'a', 'c'])).toBe(false);
  });

  it('thieu phan tu -> false', () => {
    expect(checkAnswer(ordering, ['a', 'b'])).toBe(false);
  });

  it('wordbank cung quy tac thu tu', () => {
    const wordbank = q('q2', 'wordbank', { correctSequence: ['x', 'y'] });
    expect(checkAnswer(wordbank, ['x', 'y'])).toBe(true);
    expect(checkAnswer(wordbank, ['y', 'x'])).toBe(false);
  });
});

describe('checkAnswer — hotspot', () => {
  const hotspot = q('q1', 'hotspot', { correctHotspotIds: ['h1', 'h3'] });

  it('chon dung -> true', () => {
    expect(checkAnswer(hotspot, ['h3', 'h1'])).toBe(true);
  });

  it('chon thua -> false', () => {
    expect(checkAnswer(hotspot, ['h1', 'h2', 'h3'])).toBe(false);
  });
});

describe('checkAnswer — cau tu danh gia luon dung', () => {
  it.each(['flashcard', 'likert', 'wheel'])('%s: moi dap an deu dung', (type) => {
    const question = q('q1', type, { anything: true });
    expect(checkAnswer(question, null)).toBe(true);
    expect(checkAnswer(question, 'bat ky')).toBe(true);
    expect(checkAnswer(question, { a: 1 })).toBe(true);
  });
});

describe('checkAnswer — audio/video goi cau con', () => {
  const audioMcq = q('q1', 'audio', { answerType: 'mcq', answer: { correctOptionId: 'x' } });

  it('goi dung checker ben trong', () => {
    expect(checkAnswer(audioMcq, 'x')).toBe(true);
    expect(checkAnswer(audioMcq, 'y')).toBe(false);
  });

  it('khong co dap an lon -> coi nhu dung (bai nghe tu danh gia)', () => {
    expect(checkAnswer(q('q2', 'audio', {}), 'bat ky')).toBe(true);
  });

  it('video hoat dong nhu audio', () => {
    expect(checkAnswer(q('q1', 'video', { answerType: 'mcq', answer: { correctOptionId: 'x' } }), 'x')).toBe(true);
  });
});

describe('checkAnswer — memory game', () => {
  const memory = q('q1', 'memory', { pairs: [{ id: 'p1' }, { id: 'p2' }] });

  it('ca 2 the cua moi cap da gan "matched" -> true', () => {
    expect(
      checkAnswer(memory, {
        [memoryCardIdOf({ id: 'p1' }, 'FIRST')]: 'matched',
        [memoryCardIdOf({ id: 'p1' }, 'SECOND')]: 'matched',
        [memoryCardIdOf({ id: 'p2' }, 'FIRST')]: 'matched',
        [memoryCardIdOf({ id: 'p2' }, 'SECOND')]: 'matched',
      }),
    ).toBe(true);
  });

  it('chi 1 the duoc gan -> false', () => {
    expect(
      checkAnswer(memory, {
        [memoryCardIdOf({ id: 'p1' }, 'FIRST')]: 'matched',
        [memoryCardIdOf({ id: 'p1' }, 'SECOND')]: 'matched',
      }),
    ).toBe(false);
  });
});

describe('checkAnswer — fail-safe', () => {
  it('loai cau la -> false (khong bao gio cho qua)', () => {
    expect(checkAnswer(q('q1', 'khong-ton-tai', {}), 'x')).toBe(false);
  });
});

describe('getCorrectAnswer', () => {
  it('mcq -> tra ve option dung', () => {
    const question = q('q1', 'mcq', {
      correctOptionId: 'b',
      options: [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' },
      ],
    });
    expect(getCorrectAnswer(question)).toEqual({ id: 'b', text: 'B' });
  });

  it('multi -> tra ve mang option dung', () => {
    const question = q('q1', 'multi', {
      correctOptionIds: ['a', 'c'],
      options: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    });
    expect(getCorrectAnswer(question)).toEqual([{ id: 'a' }, { id: 'c' }]);
  });

  it('fillblank -> tra ve dap an dau tien cua moi cho', () => {
    const question = q('q1', 'fillblank', {
      blanks: [{ correctAnswers: ['CBT', 'nhận thức'] }],
    });
    expect(getCorrectAnswer(question)).toEqual(['CBT']);
  });

  it('loai cau la -> null', () => {
    expect(getCorrectAnswer(q('q1', 'khong-ton-tai', {}))).toBeNull();
  });
});

describe('gradeQuiz', () => {
  const questions = [
    q('q1', 'mcq', { correctOptionId: 'a' }),
    q('q2', 'mcq', { correctOptionId: 'b' }),
    q('q3', 'mcq', { correctOptionId: 'c' }),
    q('q4', 'mcq', { correctOptionId: 'd' }),
  ];

  it('tat ca dung -> 100%, passed', () => {
    const result = gradeQuiz(questions, { q1: 'a', q2: 'b', q3: 'c', q4: 'd' });
    expect(result.score).toBe(4);
    expect(result.total).toBe(4);
    expect(result.percent).toBe(100);
    expect(result.passed).toBe(true);
  });

  it('khong tra loi -> 0%, failed', () => {
    const result = gradeQuiz(questions, null);
    expect(result.percent).toBe(0);
    expect(result.passed).toBe(false);
  });

  it('answers null van cham duoc (khong throw)', () => {
    expect(gradeQuiz(questions, undefined).total).toBe(4);
  });

  it('nguong pass mac dinh 70%', () => {
    // 3/4 = 75% -> pass
    expect(gradeQuiz(questions, { q1: 'a', q2: 'b', q3: 'c' }).passed).toBe(true);
    // 2/4 = 50% -> fail
    expect(gradeQuiz(questions, { q1: 'a', q2: 'b' }).passed).toBe(false);
  });

  it('nguong pass tuy chinh duoc', () => {
    expect(gradeQuiz(questions, { q1: 'a', q2: 'b' }, { passingScore: 40 }).passed).toBe(true);
  });

  it('trong so cau khac nhau (points)', () => {
    const weighted = [q('q1', 'mcq', { correctOptionId: 'a' }, { points: 3 }), q('q2', 'mcq', { correctOptionId: 'b' })];
    // 3/4 = 75%
    const result = gradeQuiz(weighted, { q1: 'a', q2: 'sai' });
    expect(result.score).toBe(3);
    expect(result.total).toBe(4);
    expect(result.percent).toBe(75);
  });

  it('perQuestion giu dang y dap an + dap an dung + giai thich', () => {
    const questionsWithNote = [q('q1', 'mcq', { correctOptionId: 'a' }, { explanation: 'Vì A đúng' })];
    const [first] = gradeQuiz(questionsWithNote, { q1: 'a' }).perQuestion;
    expect(first?.userAnswer).toBe('a');
    expect(first?.explanation).toBe('Vì A đúng');
    expect(first?.isCorrect).toBe(true);
    expect(first?.earned).toBe(1);
  });

  it('dap an sai -> earned = 0 nhung van giu diem cua cau', () => {
    const [first] = gradeQuiz(questions, { q1: 'sai' }).perQuestion;
    expect(first?.earned).toBe(0);
    expect(first?.points).toBe(1);
  });

  it('khong co cau -> total 0, percent 0 (khong chia 0)', () => {
    const result = gradeQuiz([], {});
    expect(result.total).toBe(0);
    expect(result.percent).toBe(0);
  });

  it('khong mutate questions dau vao', () => {
    const input = [q('q1', 'mcq', { correctOptionId: 'a' })];
    gradeQuiz(input, { q1: 'a' });
    expect(input[0]).not.toHaveProperty('earned');
  });
});
