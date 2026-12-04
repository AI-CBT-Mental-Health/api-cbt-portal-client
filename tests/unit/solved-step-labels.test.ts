/**
 * Nhan SOLVED — Provider Guide Module 15 (VA MIRECC 2021).
 *
 * Nguon su that: Provider Guide trang in 117 (handout) + trang in 113-114
 * (narrative "Strategies for Effective Problem Solving").
 *
 * | Buoc | PDF in 117 (handout)          | PDF in 113-114 (narrative)                     |
 * | ---- | ---------------------------- | --------------------------------------------- |
 * | S    | Select a Specific Problem    | S (Selecting a Problem)                       |
 * | O    | Open Your Mind               | O (Opening Your Mind to All Solutions)        |
 * | L    | List To Possible Solutions   | L (Listing the Potential Pros and Cons ...)   |
 * | V    | Verify the best solution     | V (Verifying the Best Solution)               |
 * | E    | Enact the Solution (+Steps and Time Frame of Solution) | E (Enacting the Plan)   |
 * | D    | Decide if Your Solution Worked | D (Deciding if the Plan Worked)              |
 *
 * Test nay khoa nhan tieng Viet + tieng Anh cho 6 buoc SOLVED. Chi doi nhan,
 * khong doi ma buoc.
 */
import { describe, expect, it } from 'vitest';
import { SOLVED_STEP_DETAIL, SOLVED_STEPS } from '../../src/config/constants.js';

describe('SOLVED step labels (Provider Guide Module 15)', () => {
  it('covers the six SOLVED steps in order', () => {
    expect(SOLVED_STEPS).toEqual(['S', 'O', 'L', 'V', 'E', 'D']);
  });

  it('labels L as listing possible solutions with pros and cons', () => {
    expect(SOLVED_STEP_DETAIL.L.vi).toBe('Liệt kê các giải pháp khả thi');
    expect(SOLVED_STEP_DETAIL.L.en).toBe('List possible solutions');
  });

  it('labels V as verifying the best solution', () => {
    expect(SOLVED_STEP_DETAIL.V.vi).toBe('Xác minh giải pháp tốt nhất');
    expect(SOLVED_STEP_DETAIL.V.en).toBe('Verify best solution');
  });

  it('labels E as enacting the solution steps and time frame', () => {
    expect(SOLVED_STEP_DETAIL.E.vi).toBe('Thực hiện giải pháp (các bước và khung thời gian)');
    expect(SOLVED_STEP_DETAIL.E.en).toBe('Enact solution steps and time frame');
  });

  it('keeps S, O and D aligned with the Provider Guide', () => {
    expect(SOLVED_STEP_DETAIL.S.en).toBe('Select a specific problem');
    expect(SOLVED_STEP_DETAIL.O.en).toBe('Open your mind');
    expect(SOLVED_STEP_DETAIL.D.en).toBe('Decide if your solution worked');
  });
});
