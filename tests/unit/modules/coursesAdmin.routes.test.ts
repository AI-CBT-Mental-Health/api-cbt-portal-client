/**
 * Unit test — mapping payload khoá học landing ↔ cột `treatment_curricula`.
 *
 * Phase E gộp bảng `courses` marketing vào `treatment_curricula`
 * (`is_listing = 1`). Write path mới nằm ở `coursesAdmin.routes.ts` với
 * contract giữ nguyên tên field cũ (`description`, `duration`, `sessions`,
 * `counselorId`) để FE không phải sửa.
 *
 * Test ở đây **không** cần DB — chỉ verify 2 hàm thuần mapping + Zod schema.
 * Phần ghi/đọc thật được cover bởi `tests/integration/coursesMarketing.test.ts`.
 *
 * Chạy: npx vitest run tests/unit/modules/coursesAdmin.routes.test.ts
 */
import { describe, expect, it } from 'vitest';

import {
  courseListingPayloadSchema,
  courseListingUpdateSchema,
  mapCoursePayloadToColumns,
  mapCourseRowToPayload,
} from '../../../src/modules/content/presentation/coursesAdmin.routes.js';

describe('schema payload khoá học landing', () => {
  it('chấp nhận payload đầy đủ theo contract cũ', () => {
    const parsed = courseListingPayloadSchema.safeParse({
      title: 'CBT Trầm cảm',
      subtitle: 'Chương trình 8 tuần',
      description: 'Mô tả ngắn',
      image: 'https://cdn.example.com/a.jpg',
      imagePublicId: 'mind-portal/a',
      price: 1_200_000,
      priceLabel: '1.200.000đ',
      originalPrice: '1.500.000đ',
      category: 'Trầm cảm',
      level: 'Cơ bản',
      duration: '8 tuần',
      sessions: 8,
      outcomes: ['Hiểu CBT', 'Áp dụng kỹ thuật'],
      certificate: true,
      featured: false,
      counselorId: 'demo-counselor',
    });
    expect(parsed.success).toBe(true);
  });

  it('reject field lạ (mass-assignment) — scope/isListing không được client gửi', () => {
    const withScope = courseListingPayloadSchema.safeParse({
      title: 'X',
      scope: 'personal',
    });
    expect(withScope.success).toBe(false);

    const withListing = courseListingPayloadSchema.safeParse({
      title: 'X',
      isListing: false,
    });
    expect(withListing.success).toBe(false);
  });

  it('reject title rỗng', () => {
    expect(courseListingPayloadSchema.safeParse({ title: '' }).success).toBe(false);
  });

  it('reject price âm (CHECK CK_tc_price)', () => {
    expect(courseListingPayloadSchema.safeParse({ title: 'X', price: -1 }).success).toBe(false);
  });

  it('create: price/certificate/featured có default', () => {
    const parsed = courseListingPayloadSchema.parse({ title: 'X' });
    expect(parsed.price).toBe(0);
    expect(parsed.certificate).toBe(false);
    expect(parsed.featured).toBe(false);
  });

  it('update: không có default → thiếu field thì không ghi đè giá trị cũ', () => {
    const parsed = courseListingUpdateSchema.parse({ title: 'Y' });
    expect(parsed.price).toBeUndefined();
    expect(parsed.certificate).toBeUndefined();
    expect(parsed.featured).toBeUndefined();
  });
});

describe('mapCoursePayloadToColumns — payload cũ → tên cột DB', () => {
  it('map đúng tên cột (4 field đổi tên)', () => {
    const columns = mapCoursePayloadToColumns({
      title: 'CBT Trầm cảm',
      description: 'Mô tả',
      duration: '8 tuần',
      sessions: 8,
      counselorId: 'demo-counselor',
    });

    expect(columns.title).toBe('CBT Trầm cảm');
    expect(columns.summary).toBe('Mô tả');
    expect(columns.durationLabel).toBe('8 tuần');
    expect(columns.sessionCount).toBe(8);
    expect(columns.marketingCounselorId).toBe('demo-counselor');
  });

  it('outcomes được serialize thành JSON string', () => {
    const columns = mapCoursePayloadToColumns({ outcomes: ['a', 'b'] });
    expect(columns.outcomes).toBe('["a","b"]');
  });

  it('outcomes rỗng → "[]" chứ không phải null', () => {
    const columns = mapCoursePayloadToColumns({ outcomes: [] });
    expect(columns.outcomes).toBe('[]');
  });

  it('field không có trong payload thì không xuất hiện trong columns', () => {
    const columns = mapCoursePayloadToColumns({ title: 'X' });
    expect(Object.keys(columns)).toEqual(['title']);
  });
});

describe('mapCourseRowToPayload — row DB → payload cũ', () => {
  const row = {
    id: 'lst-1',
    title: 'CBT Trầm cảm',
    subtitle: 'Chương trình 8 tuần',
    summary: 'Mô tả',
    image: null,
    imagePublicId: null,
    price: 1_200_000,
    priceLabel: '1.200.000đ',
    originalPrice: null,
    category: 'Trầm cảm',
    level: 'Cơ bản',
    durationLabel: '8 tuần',
    sessionCount: 8,
    outcomes: '["a","b"]',
    certificate: true,
    featured: false,
    marketingCounselorId: 'demo-counselor',
    scope: 'global',
    isListing: true,
  };

  it('map ngược đúng tên cũ', () => {
    const payload = mapCourseRowToPayload(row);
    expect(payload.description).toBe('Mô tả');
    expect(payload.duration).toBe('8 tuần');
    expect(payload.sessions).toBe(8);
    expect(payload.counselorId).toBe('demo-counselor');
    expect(payload.id).toBe('lst-1');
  });

  it('outcomes parse từ JSON string về array', () => {
    expect(mapCourseRowToPayload(row).outcomes).toEqual(['a', 'b']);
  });

  it('outcomes JSON hỏng → mảng rỗng (không làm sập trang)', () => {
    expect(mapCourseRowToPayload({ ...row, outcomes: '{không phải JSON' }).outcomes).toEqual([]);
  });

  it('outcomes null → mảng rỗng', () => {
    expect(mapCourseRowToPayload({ ...row, outcomes: null }).outcomes).toEqual([]);
  });

  it('round-trip: payload → columns → payload giữ nguyên giá trị', () => {
    const original = {
      title: 'CBT',
      subtitle: 'Sub',
      description: 'Desc',
      image: 'https://x/y.jpg',
      imagePublicId: 'pid',
      price: 500,
      priceLabel: '500đ',
      originalPrice: '700đ',
      category: 'Lo âu',
      level: 'Nâng cao',
      duration: '4 tuần',
      sessions: 4,
      outcomes: ['x'],
      certificate: false,
      featured: true,
      counselorId: 'u-1',
    };
    const columns = mapCoursePayloadToColumns(original);
    const back = mapCourseRowToPayload({ ...row, ...columns });
    expect(back).toMatchObject(original);
  });
});
