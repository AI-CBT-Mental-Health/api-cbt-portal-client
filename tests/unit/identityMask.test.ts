/**
 * Test cho helper `identityMask` (BE) — verify format mask name, mask city,
 * quyết định mask theo role, self-bypass.
 */
import { describe, it, expect } from 'vitest';
import {
  maskFullName,
  onlyCity,
  canSeeRealIdentity,
  canSeeFullCounselorProfile,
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
    expect(onlyCity('123 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh')).toBe('TP. Hồ Chí Minh');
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

describe('counselor profile visibility', () => {
  it('admin, supervisor và therapist đều thấy hồ sơ đầy đủ', () => {
    for (const role of ['admin', 'supervisor', 'therapist'] as const) {
      expect(canSeeFullCounselorProfile(role)).toBe(true);
      expect(shouldMaskCounselor(role)).toBe(false);
    }
  });

  it('chỉ client bị mask; khách public giữ hồ sơ nhưng không lộ liên hệ', () => {
    expect(canSeeFullCounselorProfile('client')).toBe(false);
    expect(shouldMaskCounselor('client')).toBe(true);
    expect(shouldMaskCounselor(null)).toBe(true);
  });
});

describe('maskCounselorForAudience', () => {
  const counselor = {
    id: 'u-2',
    fullName: 'Phạm Hoàng Sơn',
    nickname: 'Cô Linh',
    uniqueCode: '@co-linh-2m8q',
    displayName: 'Cô Linh (@co-linh-2m8q)',
    email: 'son@example.com',
    phone: '0901234567',
    avatar: 'avatars/abc',
    location: 'Quận 1, TP. HCM',
    responseTime: 'Trong 2 giờ',
    title: 'Therapist',
  };

  it('admin, supervisor và therapist thấy hồ sơ đầy đủ', () => {
    for (const role of ['admin', 'supervisor', 'therapist'] as const) {
      expect(maskCounselorForAudience(counselor, role)).toEqual(counselor);
    }
  });

  it('client thấy `Biệt danh (@mã)` — không phải tên pháp lý đã mask', () => {
    const out = maskCounselorForAudience(counselor, 'client');
    // `Họ + ***` không phân biệt được hai người trùng họ → dùng biệt danh
    // kèm mã định danh unique.
    expect(out.fullName).toBe('Cô Linh (@co-linh-2m8q)');
    expect(out.email).toBeNull();
    expect(out.phone).toBeNull();
    expect(out.avatar).toBeNull();
    expect(out.responseTime).toBeNull();
    expect(out.location).toBe('TP. HCM');
  });

  it('client không thấy tên pháp lý ở bất kỳ field nào', () => {
    const out = maskCounselorForAudience(counselor, 'client');
    expect(JSON.stringify(out)).not.toContain('Phạm Hoàng Sơn');
  });

  it('thiếu `displayName` thì fallback sang biệt danh', () => {
    const { displayName: _drop, ...withoutDisplayName } = counselor;
    const out = maskCounselorForAudience(withoutDisplayName, 'client');
    expect(out.fullName).toBe('Cô Linh');
  });

  it('therapist xem hồ sơ counselor khác vẫn thấy đầy đủ', () => {
    expect(maskCounselorForAudience(counselor, 'therapist')).toEqual(counselor);
  });

  it('anonymous thấy tên/avatar nhưng không thấy liên hệ', () => {
    const out = maskCounselorForAudience(counselor, null);
    expect(out.fullName).toBe(counselor.fullName);
    expect(out.avatar).toBe(counselor.avatar);
    expect(out.email).toBeNull();
    expect(out.phone).toBeNull();
    expect(out.location).toBe('TP. HCM');
  });

  it('giữ nguyên các field khác (title, rating, ...)', () => {
    const out = maskCounselorForAudience(counselor, 'client');
    expect(out.title).toBe('Therapist');
    expect(out.id).toBe('u-2');
  });
});
