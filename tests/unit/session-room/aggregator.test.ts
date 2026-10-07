/**
 * shapePhqTrend — pure helper test.
 *
 * Test sort ASC + ISO serialization, khong phu thuoc DB.
 */
import { describe, expect, it } from 'vitest';
import { shapePhqTrend } from '../../../src/modules/session-room/application/getSessionRoom.js';

describe('shapePhqTrend', () => {
  it('sort ASC theo assessedAt', () => {
    const result = shapePhqTrend([
      { assessedAt: new Date('2026-03-01T00:00:00Z'), score: 18, severity: 'moderately-severe' },
      { assessedAt: new Date('2026-01-15T00:00:00Z'), score: 22, severity: 'severe' },
      { assessedAt: new Date('2026-02-10T00:00:00Z'), score: 20, severity: 'severe' },
    ]);
    expect(result.map((r: { score: number }) => r.score)).toEqual([22, 20, 18]);
  });

  it('serialize assessedAt thanh ISO string', () => {
    const result = shapePhqTrend([
      { assessedAt: new Date('2026-01-15T10:30:00Z'), score: 10, severity: 'moderate' },
    ]);
    expect(result[0]?.assessedAt).toBe('2026-01-15T10:30:00.000Z');
    expect(result[0]?.severity).toBe('moderate');
  });

  it('khong mutate tham so input', () => {
    const input = [
      { assessedAt: new Date('2026-02-01T00:00:00Z'), score: 5, severity: 'mild' },
      { assessedAt: new Date('2026-01-01T00:00:00Z'), score: 10, severity: 'moderate' },
    ];
    const inputCopy = input.map((a) => ({ ...a }));
    shapePhqTrend(input);
    expect(input).toEqual(inputCopy);
  });

  it('tra ve mang rong khi input rong', () => {
    expect(shapePhqTrend([])).toEqual([]);
  });
});