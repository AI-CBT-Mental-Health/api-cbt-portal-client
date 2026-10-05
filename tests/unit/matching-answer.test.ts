/**
 * Helpers cho cau `matching` + `memory` — khoa hoat dinh ghep cap.
 *
 * Hau to `::right` la DIEM SANG: bo qua no thi grader luon tra dung
 * vi mapping[left] = rightPair.id tao ra mapping "dung" vo ta.
 */
import { describe, expect, it } from 'vitest';
import {
  MEMORY_CARD_SUFFIX,
  MEMORY_MATCHED,
  RIGHT_SUFFIX,
  countMatchingProgress,
  countMemoryProgress,
  isPairCorrect,
  linkPair,
  matchingAnswerKey,
  memoryCardIdOf,
  rightIdOf,
  unlinkPair,
} from '../../src/modules/quiz/domain/matchingAnswer.js';

const pairs = [
  { id: 'p1', left: 'A', right: 'B' },
  { id: 'p2', left: 'C', right: 'D' },
];

describe('rightIdOf', () => {
  it('them hau to ::right', () => {
    expect(rightIdOf({ id: 'p1' })).toBe(`p1${RIGHT_SUFFIX}`);
  });

  it('id goc va id moi KHAC nhau', () => {
    // Neu bang nhau, mapping[left] = right.id se tao mapping "dung" gia.
    expect(rightIdOf({ id: 'p1' })).not.toBe('p1');
  });
});

describe('memoryCardIdOf', () => {
  it('tao 2 id the cho moi cap', () => {
    expect(memoryCardIdOf({ id: 'p1' }, 'FIRST')).toBe(`p1${MEMORY_CARD_SUFFIX.FIRST}`);
    expect(memoryCardIdOf({ id: 'p1' }, 'SECOND')).toBe(`p1${MEMORY_CARD_SUFFIX.SECOND}`);
  });

  it('2 mat the khac nhau', () => {
    expect(memoryCardIdOf({ id: 'p1' }, 'FIRST')).not.toBe(
      memoryCardIdOf({ id: 'p1' }, 'SECOND'),
    );
  });
});

describe('matchingAnswerKey', () => {
  it('sinh mapping dung theo rightIdOf', () => {
    expect(matchingAnswerKey(pairs)).toEqual({ p1: 'p1::right', p2: 'p2::right' });
  });

  it('mang rong -> object rong', () => {
    expect(matchingAnswerKey([])).toEqual({});
  });
});

describe('isPairCorrect', () => {
  it('dung -> true', () => {
    expect(isPairCorrect({ p1: 'p1::right' }, { id: 'p1' })).toBe(true);
  });

  it('sai -> false', () => {
    expect(isPairCorrect({ p1: 'p1' }, { id: 'p1' })).toBe(false);
  });

  it('answer null -> false', () => {
    expect(isPairCorrect(null, { id: 'p1' })).toBe(false);
  });
});

describe('linkPair — bat bien', () => {
  it('noi cap moi', () => {
    expect(linkPair(null, 'p1', 'p1::right')).toEqual({ p1: 'p1::right' });
  });

  it('noi lai cap da co -> ghi de, khong nhan ban', () => {
    expect(linkPair({ p1: 'p1::right' }, 'p1', 'p2::right')).toEqual({ p1: 'p2::right' });
  });

  it('tu rut mapping cu cua ve phai truoc', () => {
    // Truoc: p1 -> p2::right. Sau khi noi p2 -> p2::right thi p1 mat ve phai.
    expect(linkPair({ p1: 'p2::right' }, 'p2', 'p2::right')).toEqual({ p2: 'p2::right' });
  });

  it('khong mutate input', () => {
    const input = { p1: 'p1::right' };
    linkPair(input, 'p2', 'p2::right');
    expect(input).toEqual({ p1: 'p1::right' });
  });
});

describe('unlinkPair — bat bien', () => {
  it('rut cap', () => {
    expect(unlinkPair({ p1: 'p1::right', p2: 'p2::right' }, 'p1')).toEqual({ p2: 'p2::right' });
  });

  it('null -> rong', () => {
    expect(unlinkPair(null, 'p1')).toEqual({});
  });

  it('cap khong ton tai -> khong loi', () => {
    expect(unlinkPair({ p1: 'x' }, 'p9')).toEqual({ p1: 'x' });
  });
});

describe('countMatchingProgress', () => {
  it('0/2 -> complete=false', () => {
    expect(countMatchingProgress(pairs, {})).toEqual({ correct: 0, total: 2, complete: false });
  });

  it('1/2 -> complete=false', () => {
    expect(countMatchingProgress(pairs, { p1: 'p1::right' }).correct).toBe(1);
    expect(countMatchingProgress(pairs, { p1: 'p1::right' }).complete).toBe(false);
  });

  it('2/2 -> complete=true', () => {
    expect(countMatchingProgress(pairs, { p1: 'p1::right', p2: 'p2::right' }).complete).toBe(true);
  });

  it('pairs rong -> complete=false (khong vacuous-truth)', () => {
    expect(countMatchingProgress([], { p1: 'p1::right' }).complete).toBe(false);
  });

  it('null pairs -> total 0', () => {
    expect(countMatchingProgress(null, null).total).toBe(0);
  });
});

describe('countMemoryProgress', () => {
  it('khong cap nao ghep -> 0', () => {
    expect(countMemoryProgress(pairs, {})).toEqual({ matched: 0, total: 2, complete: false });
  });

  it('ghep 1 cap -> matched 1', () => {
    const answer = { [memoryCardIdOf(pairs[0]!, 'FIRST')]: MEMORY_MATCHED };
    expect(countMemoryProgress(pairs, answer).matched).toBe(1);
  });

  it('chi mat FIRST da gan -> van tinh la da ghep (1 the la du de chan flip)', () => {
    const answer = { [memoryCardIdOf(pairs[0]!, 'FIRST')]: MEMORY_MATCHED };
    expect(countMemoryProgress(pairs, answer).complete).toBe(false);
  });

  it('tat ca ghep -> complete=true', () => {
    const answer = Object.fromEntries(
      pairs.flatMap((p) => [
        [memoryCardIdOf(p, 'FIRST'), MEMORY_MATCHED],
        [memoryCardIdOf(p, 'SECOND'), MEMORY_MATCHED],
      ]),
    );
    expect(countMemoryProgress(pairs, answer).complete).toBe(true);
  });
});
