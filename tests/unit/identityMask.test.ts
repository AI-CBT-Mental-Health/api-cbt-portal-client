/**
 * Test cho helper `identityMask` (BE) — verify format mask name, mask city,
 * quyết định mask theo role, self-bypass.
 */
import { describe, it, expect } from 'vitest';
import {
  maskFullName,
  onlyCity,
  canSeeRealIdentity,
  shouldMaskCounselor,
  maskCounselorForAudience,
} from '../../src/core/format/identityMask.js';

describe('maskFullName', () => {
  it('mask tên 3 chữ VN: "Phạm Hoàng Sơn" → "Phạm H**** S**"', () => {
    expect(maskFullName('Phạm Hoàng Sơn')).toBe('Phạm H**** S**');
  });

  it('mask tên 2 chữ: "Trần Tùng" → "Trần T**"', () => {
    expect(maskFullName('Trần Tùng')).toBe('Trần T**');
  });

  it('giữ nguyên 1 từ (tên nước ngoài)', () => {
    expect(maskFullName('Madonna')).toBe('Madonna');
  });

  it('trả null với null/undefined/empty', () => {
    expect(maskFullName(null)).toBeNull();
    expect(maskFullName(undefined)).toBeNull();
    expect(maskFullName('')).toBeNull();
    expect(maskFullName('   ')).toBeNull();
  });

  it('trim whitespace thừa', () => {
    expect(maskFullName('  Phạm   Hoàng    Sơn  ')).toBe('Phạm H**** S**');
  });

  it('4+ từ: chỉ mask chữ giữa và tên cuối', () => {
    expect(maskFullName('Nguyễn Văn A B')).toBe('Nguyễn V**** B**');
  });
});

describe('onlyCity', () => {
  it('lấy thành phố cuối: "Quận 1, TP.HCM" → "TP.HCM"', () => {
    expect(onlyCity('Quận 1, TP.HCM')).toBe('TP.HCM');
  });

  it('address dài: lấy phần sau dấu phẩy cuối', () => {
    expect(onlyCity('123 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh')).toBe(
      'TP. Hồ Chí Minh',
    );
  });

  it('không dấu phẩy: trả nguyên', () => {
    expect(onlyCity('Hà Nội')).toBe('Hà Nội');
  });

  it('trả null cho null/empty', () => {
    expect(onlyCity(null)).toBeNull();
    expect(onlyCity('')).toBeNull();
    expect(onlyCity('  ')).toBeNull();
  });
});

describe('canSeeRealIdentity', () => {
  it('admin/supervisor thấy full', () => {
    expect(canSeeRealIdentity('admin')).toBe(true);
    expect(canSeeRealIdentity('supervisor')).toBe(true);
  });

  it('therapist/client/anonymous thấy masked', () => {
    expect(canSeeRealIdentity('therapist')).toBe(false);
    expect(canSeeRealIdentity('client')).toBe(false);
    expect(canSeeRealIdentity(null)).toBe(false);
    expect(canSeeRealIdentity(undefined)).toBe(false);
  });
});

describe('shouldMaskCounselor', () => {
  it('staff không bị mask', () => {
    expect(shouldMaskCounselor('admin', 'u-1', 'u-2')).toBe(false);
    expect(shouldMaskCounselor('supervisor', 'u-1', 'u-2')).toBe(false);
  });

  it('self-bypass: therapist xem chính mình', () => {
    expect(shouldMaskCounselor('therapist', 'u-1', 'u-1')).toBe(false);
  });

  it('therapist xem người khác: mask', () => {
    expect(shouldMaskCounselor('therapist', 'u-1', 'u-2')).toBe(true);
  });

  it('anonymous: mask', () => {
    expect(shouldMaskCounselor(null, null, 'u-1')).toBe(true);
  });
});

describe('maskCounselorForAudience', () => {
  const counselor = {
    id: 'u-2',
    fullName: 'Phạm Hoàng Sơn',
    email: 'son@example.com',
    phone: '0901234567',
    avatar: 'avatars/abc',
    location: 'Quận 1, TP. HCM',
    responseTime: 'Trong 2 giờ',
    title: 'Therapist',
  };

  it('staff thấy raw', () => {
    expect(maskCounselorForAudience(counselor, 'admin', 'u-1', 'u-2')).toEqual(
      counselor,
    );
  });

  it('therapist self thấy raw (self-bypass)', () => {
    expect(maskCounselorForAudience(counselor, 'therapist', 'u-2', 'u-2')).toEqual(
      counselor,
    );
  });

  it('client thấy masked', () => {
    const out = maskCounselorForAudience(counselor, 'client', 'u-1', 'u-2');
    expect(out.fullName).toBe('Phạm H**** S**');
    expect(out.email).toBeNull();
    expect(out.phone).toBeNull();
    expect(out.avatar).toBeNull();
    expect(out.responseTime).toBeNull();
    expect(out.location).toBe('TP. HCM');
  });

  it('therapist xem therapist khác: masked', () => {
    const out = maskCounselorForAudience(counselor, 'therapist', 'u-1', 'u-2');
    expect(out.fullName).toBe('Phạm H**** S**');
    expect(out.email).toBeNull();
  });

  it('anonymous: masked', () => {
    const out = maskCounselorForAudience(counselor, null, null, 'u-2');
    expect(out.fullName).toBe('Phạm H**** S**');
  });

  it('giữ nguyên các field khác (title, rating, ...)', () => {
    const out = maskCounselorForAudience(counselor, 'client', 'u-1', 'u-2');
    expect(out.title).toBe('Therapist');
    expect(out.id).toBe('u-2');
  });
});
