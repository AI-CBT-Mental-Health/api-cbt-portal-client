import { describe, expect, it } from 'vitest';

import { compareSeverity, normalizeSeverity } from '../../src/config/constants.js';

describe('normalizeSeverity', () => {
  it('chuẩn hoá underscore và hyphen về cùng một dạng', () => {
    expect(normalizeSeverity('moderately_severe')).toBe('moderately-severe');
    expect(normalizeSeverity('moderately-severe')).toBe('moderately-severe');
  });

  it('ánh xạ bí danh tiếng Việt và tiếng Anh', () => {
    expect(normalizeSeverity('trung-binh')).toBe('moderate');
    expect(normalizeSeverity('trung-binh-nang')).toBe('moderately-severe');
    expect(normalizeSeverity('nang')).toBe('severe');
    expect(normalizeSeverity('nhe')).toBe('mild');
    expect(normalizeSeverity('none')).toBe('minimal');
    expect(normalizeSeverity('minimum')).toBe('minimal');
    expect(normalizeSeverity('light')).toBe('mild');
    expect(normalizeSeverity('mod-severe')).toBe('moderately-severe');
  });

  it('bỏ khoảng trắng và không phân biệt hoa thường', () => {
    expect(normalizeSeverity('  SEVERE  ')).toBe('severe');
  });

  it('giá trị rỗng hoặc lạ → null', () => {
    expect(normalizeSeverity(null)).toBeNull();
    expect(normalizeSeverity(undefined)).toBeNull();
    expect(normalizeSeverity('')).toBeNull();
    expect(normalizeSeverity('khong-ton-tai')).toBeNull();
  });
});

describe('compareSeverity', () => {
  it('so sánh theo thứ tự tăng dần', () => {
    expect(compareSeverity('moderately_severe', 'severe')).toBeLessThan(0);
    expect(compareSeverity('severe', 'moderately-severe')).toBeGreaterThan(0);
    expect(compareSeverity('moderate', 'trung-binh')).toBe(0);
  });

  it('giá trị không rõ coi như minimal', () => {
    expect(compareSeverity('khong-ro', 'minimal')).toBe(0);
  });
});
