/**
 * Session content — giáo án (lesson plan) + tài liệu đính kèm (materials) của một buổi học.
 *
 * `materials` lưu trong cột `ntext` dạng JSON array. Dữ liệu hỏng không được làm
 * sập endpoint danh sách curriculum, và phần tử sai shape phải bị loại.
 */
import { describe, expect, it } from 'vitest';

import {
  MAX_MATERIALS_PER_SESSION,
  materialSchema,
  parseMaterials,
  redactSessionContent,
  serializeMaterials,
} from '../../../src/modules/treatment/domain/sessionContent.js';

const valid = {
  url: 'https://res.cloudinary.com/demo/raw/upload/v1/slides.pptx',
  name: 'slides.pptx',
  mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  size: 1024,
  publicId: 'cbt/slides',
};

describe('parseMaterials', () => {
  it('null / undefined / chuỗi rỗng → mảng rỗng', () => {
    expect(parseMaterials(null)).toEqual([]);
    expect(parseMaterials(undefined)).toEqual([]);
    expect(parseMaterials('')).toEqual([]);
  });

  it('JSON hỏng hoặc không phải array → mảng rỗng', () => {
    expect(parseMaterials('{broken')).toEqual([]);
    expect(parseMaterials('{"a":1}')).toEqual([]);
  });

  it('chuỗi JSON hợp lệ → mảng material', () => {
    expect(parseMaterials(JSON.stringify([valid]))).toEqual([valid]);
  });

  it('đã là mảng → giữ nguyên (idempotent)', () => {
    expect(parseMaterials([valid])).toEqual([valid]);
  });

  it('loại phần tử sai shape, giữ phần tử đúng', () => {
    const raw = JSON.stringify([valid, { url: 'not-a-url' }, 42, null]);
    expect(parseMaterials(raw)).toEqual([valid]);
  });

  it('loại url không phải https (chặn javascript:/http: khi render link)', () => {
    const raw = JSON.stringify([
      { ...valid, url: 'javascript:alert(1)' },
      { ...valid, url: 'http://insecure.example/a.pdf' },
    ]);
    expect(parseMaterials(raw)).toEqual([]);
  });
});

describe('materialSchema', () => {
  it('chấp nhận material tối thiểu (url + name)', () => {
    const result = materialSchema.safeParse({ url: valid.url, name: 'a.pdf' });
    expect(result.success).toBe(true);
  });

  it('từ chối url http và url rỗng', () => {
    expect(materialSchema.safeParse({ ...valid, url: 'http://x.test/a.pdf' }).success).toBe(false);
    expect(materialSchema.safeParse({ ...valid, url: '' }).success).toBe(false);
  });

  it('từ chối name rỗng và size âm', () => {
    expect(materialSchema.safeParse({ ...valid, name: '' }).success).toBe(false);
    expect(materialSchema.safeParse({ ...valid, size: -1 }).success).toBe(false);
  });
});

describe('serializeMaterials', () => {
  it('mảng → chuỗi JSON để ghi vào ntext', () => {
    expect(JSON.parse(serializeMaterials([valid]))).toEqual([valid]);
  });

  it('undefined → "[]"', () => {
    expect(serializeMaterials(undefined)).toBe('[]');
  });

  it('cắt số lượng vượt giới hạn', () => {
    const many = Array.from({ length: MAX_MATERIALS_PER_SESSION + 5 }, (_, i) => ({
      ...valid,
      name: `f${i}.pdf`,
    }));
    expect(JSON.parse(serializeMaterials(many))).toHaveLength(MAX_MATERIALS_PER_SESSION);
  });
});

describe('redactSessionContent', () => {
  const curriculum = {
    id: 'cur-1',
    title: 'CBT',
    sessions: [
      { number: 1, title: 'Buổi 1', objectives: ['a'], lessonPlan: '<p>x</p>', materials: [valid] },
    ],
  };

  it('xoá giáo án + tài liệu, giữ nguyên các field còn lại', () => {
    const out = redactSessionContent(curriculum);
    expect(out.sessions[0]).toEqual({
      number: 1,
      title: 'Buổi 1',
      objectives: ['a'],
      lessonPlan: null,
      materials: [],
    });
    expect(out.title).toBe('CBT');
  });

  it('không mutate đối tượng gốc', () => {
    redactSessionContent(curriculum);
    expect(curriculum.sessions[0]!.lessonPlan).toBe('<p>x</p>');
    expect(curriculum.sessions[0]!.materials).toHaveLength(1);
  });
});
