/**
 * Curriculum API shape — parse cột JSON trước khi trả về cho FE.
 *
 * ## Bối cảnh
 *
 * Cột `target_specialty` / `population_suitability` / `techniques` của
 * `treatment_curricula` là `ntext` — tức chuỗi JSON trong DB. Nếu route trả
 * nguyên chuỗi, FE gọi `.map()` trực tiếp sẽ crash toàn trang
 * (`c.targetSpecialty?.slice(...).map is not a function`).
 *
 * Vì vậy service parse sẵn ở `attachSessions` — điểm duy nhất mọi
 * curriculum đều đi qua.
 */
import { describe, expect, it } from 'vitest';

import { parseJsonArray } from '../../../src/modules/treatment/application/TreatmentService.js';

describe('parseJsonArray — parse cột ntext của curriculum', () => {
  it('chuỗi JSON hợp lệ → mảng', () => {
    expect(parseJsonArray<string>('["Trầm cảm", "Lo âu"]')).toEqual(['Trầm cảm', 'Lo âu']);
  });

  it('mảng rỗng → mảng rỗng', () => {
    expect(parseJsonArray<string>('[]')).toEqual([]);
  });

  it('null / undefined → mảng rỗng', () => {
    expect(parseJsonArray<string>(null)).toEqual([]);
    expect(parseJsonArray<string>(undefined)).toEqual([]);
  });

  it('chuỗi rỗng → mảng rỗng', () => {
    expect(parseJsonArray<string>('')).toEqual([]);
  });

  it('JSON hỏng → mảng rỗng (nuốt lỗi, không làm sập endpoint)', () => {
    expect(parseJsonArray<string>('{broken')).toEqual([]);
    expect(parseJsonArray<string>('not json at all')).toEqual([]);
  });

  it('JSON không phải array → mảng rỗng', () => {
    expect(parseJsonArray<string>('{"a":1}')).toEqual([]);
    expect(parseJsonArray<string>('42')).toEqual([]);
  });

  it('mảng đã parse → giữ nguyên (idempotent)', () => {
    // `attachSessions` parse sẵn rồi `toShape` gọi lại `parseJsonArray` →
    // không được làm mất dữ liệu.
    expect(parseJsonArray<string>(['A', 'B'])).toEqual(['A', 'B']);
    expect(parseJsonArray<string>([])).toEqual([]);
  });
});
