/**
 * Matcher 5P-only: sau khi purge ranking theo PHQ-9/GAD-7, module matcher
 * không còn được export hàm xếp hạng dựa trên thang điểm.
 *
 * Test này khoá yêu cầu "không giữ scores suy thứ tự": một lần vô tình
 * khôi phục `rankCounselors`/`matchScore` sẽ làm fail ngay.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as matcher from '../../src/modules/matching/domain/matcher.js';

describe('matcher.ts — không còn ranking dựa PHQ-9/GAD-7', () => {
  it('không export rankCounselors', () => {
    expect('rankCounselors' in matcher).toBe(false);
  });

  it('không export helper gợi ý suy từ điểm số', () => {
    expect('suggestSpecialty' in matcher).toBe(false);
  });

  it('không còn tham chiếu phq9Score/gad7Score/matchScore trong source', () => {
    const source = readFileSync(
      new URL('../../src/modules/matching/domain/matcher.ts', import.meta.url),
      'utf8',
    );
    expect(source).not.toMatch(/phq9Score|gad7Score|matchScore/);
  });
});
