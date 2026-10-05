/**
 * Pure helpers cho 2 loai cau dua tren `pairs` (matching + memory game).
 *
 * Port 1-1 tu `cbt-portal-client/src/features/quiz/domain/matchingAnswer.js`.
 *
 * VI SAO PHAI CO HẬU TỐ `::right`: schema luu MOT `id` chung cho ca vế trái
 * lẫn vế phải, nen neu player ghi `mapping[left] = rightPair.id` thi mapping
 * luon la `{p1:'p1', p2:'p2'` bat ke user click vế phải nào, va grader luon
 * tra dung. Sinh id RIENG cho vế phải la cach sua ma van giu duoc JSON cu.
 */

/** Hậu tố phân biệt vế phải với vế trái. */
export const RIGHT_SUFFIX = '::right';

/** Marker trạng thái thẻ trong memory game. */
export const MEMORY_CARD_SUFFIX = { FIRST: '-1', SECOND: '-2' } as const;
export const MEMORY_MATCHED = 'matched';

export interface PairLike {
  id: string;
  left?: string;
  right?: string;
}

/** Id cua ve phai tuong ung mot pair. */
export function rightIdOf(pair: { id: string }): string {
  return `${pair.id}${RIGHT_SUFFIX}`;
}

/** Id cua 2 the (face1/face2) thuoc mot pair cua memory game. */
export function memoryCardIdOf(
  pair: { id: string },
  face: keyof typeof MEMORY_CARD_SUFFIX,
): string {
  return `${pair.id}${MEMORY_CARD_SUFFIX[face]}`;
}

/** Dap an mau cho cau matching: { [leftPairId]: rightId }. */
export function matchingAnswerKey(pairs: readonly PairLike[]): Record<string, string> {
  return Object.fromEntries(pairs.map((p) => [p.id, rightIdOf(p)]));
}

/** Mot cap da noi dung hay chua. */
export function isPairCorrect(
  answer: Record<string, unknown> | null | undefined,
  pair: { id: string },
): boolean {
  return answer?.[pair.id] === rightIdOf(pair);
}

/** Noi ve trai -> ve phai. Tu rut mapping cu cua ca hai ben. Bat bien. */
export function linkPair(
  answer: Record<string, unknown> | null | undefined,
  leftId: string,
  rightId: string,
): Record<string, unknown> {
  const next = { ...(answer ?? {}) };
  for (const key of Object.keys(next)) {
    if (key !== leftId && next[key] === rightId) delete next[key];
  }
  next[leftId] = rightId;
  return next;
}

/** Bo ve trai khoi answer (rut luon ve phai tuong ung). */
export function unlinkPair(
  answer: Record<string, unknown> | null | undefined,
  leftId: string,
): Record<string, unknown> {
  const next = { ...(answer ?? {}) };
  delete next[leftId];
  return next;
}

/** So cap da noi dung / tong so cap. */
export function countMatchingProgress(
  pairs: readonly PairLike[] | null | undefined,
  answer: Record<string, unknown> | null | undefined,
): { correct: number; total: number; complete: boolean } {
  const list = pairs ?? [];
  const correct = list.filter((p) => isPairCorrect(answer, p)).length;
  return { correct, total: list.length, complete: list.length > 0 && correct === list.length };
}

/** So cap da ghep trong memory game. */
export function countMemoryProgress(
  pairs: readonly PairLike[] | null | undefined,
  answer: Record<string, unknown> | null | undefined,
): { matched: number; total: number; complete: boolean } {
  const list = pairs ?? [];
  const matched = list.filter(
    (p) => answer?.[memoryCardIdOf(p, 'FIRST')] === MEMORY_MATCHED,
  ).length;
  return { matched, total: list.length, complete: list.length > 0 && matched === list.length };
}
