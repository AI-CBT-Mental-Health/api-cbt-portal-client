/**
 * Helper mask danh tính tham vấn viên và client cho response trả về client.
 *
 * Quy tắc: client ↔ therapist chỉ liên lạc qua chat nội bộ, nên mọi field cho
 * phép liên lạc NGOÀI hệ thống phải ẩn với non-staff (admin/supervisor mới
 * thấy đầy đủ). Therapist xem CHÍNH MÌNH thì vẫn thấy full để sửa hồ sơ.
 *
 * - `email`/`phone` → `null`
 * - `avatar` → `null` (chống reverse image search)
 * - `responseTime` → `null` (tránh lộ múi giờ/lịch trình)
 * - `location` → chỉ giữ thành phố cuối cùng ("Quận 1, TP.HCM" → "TP.HCM")
 * - `fullName` → mask kiểu "Phạm Hoàng Sơn" → "Phạm H**** S**"
 *
 * Lưu ý: đây là mask ở layer dữ liệu/API. Nếu người dùng biết `publicId`
 * Cloudinary thì vẫn truy cập asset qua CDN được (chặn tận asset cần signed URL,
 * nằm ngoài scope).
 */
import type { Role } from '../../config/constants.js';

/** Mask 1 chuỗi tên. "Phạm Hoàng Sơn" → "Phạm H**** S**". */
export function maskFullName(fullName: string | null | undefined): string | null {
  if (!fullName) return null;
  const trimmed = fullName.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return parts[0]!;
  if (parts.length === 2) {
    return `${parts[0]} ${parts[1]!.charAt(0)}**`;
  }
  const first = parts[0]!;
  const middle = parts[1]!.charAt(0) + '****';
  const last = parts[parts.length - 1]!.charAt(0) + '**';
  return `${first} ${middle} ${last}`;
}

/**
 * Lấy phần thành phố cuối cùng trong chuỗi location.
 * "123 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh" → "TP. Hồ Chí Minh"
 * "Quận 1, TP.HCM" → "TP.HCM"
 * "Hà Nội" → "Hà Nội"
 * null/'' → null
 */
export function onlyCity(location: string | null | undefined): string | null {
  if (!location) return null;
  const trimmed = location.trim();
  if (!trimmed) return null;
  if (!trimmed.includes(',')) return trimmed;
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

/** Staff (admin/supervisor) là nhóm duy nhất thấy full identity. */
export function canSeeRealIdentity(role: Role | null | undefined): boolean {
  return role === 'admin' || role === 'supervisor';
}

/**
 * Quyết định có nên mask counselor này không. Trả `false` nếu viewer là staff
 * hoặc chính counselor đang xem hồ sơ của mình.
 */
export function shouldMaskCounselor(
  viewerRole: Role | null | undefined,
  viewerId: string | null | undefined,
  targetUserId: string,
): boolean {
  if (canSeeRealIdentity(viewerRole)) return false;
  if (viewerId && viewerId === targetUserId) return false;
  return true;
}

/**
 * Áp dụng mask trên 1 counselor object theo audience.
 *
 * @param counselor - shape từ `toPublicCounselor` (fullName, avatar, email,
 *   phone, responseTime, location, ...).
 * @param viewerRole - role của người gọi API, hoặc null nếu anonymous.
 * @param viewerId - id người gọi API, hoặc null nếu anonymous.
 * @param targetUserId - id user của counselor đang bị xem (để check self).
 */
export function maskCounselorForAudience<T extends Record<string, unknown>>(
  counselor: T,
  viewerRole: Role | null | undefined,
  viewerId: string | null | undefined,
  targetUserId: string,
): T {
  if (!shouldMaskCounselor(viewerRole, viewerId, targetUserId)) return counselor;
  return {
    ...counselor,
    fullName: maskFullName(counselor.fullName as string | null | undefined),
    avatar: null,
    email: null,
    phone: null,
    responseTime: null,
    location: onlyCity(counselor.location as string | null | undefined),
  };
}

/**
 * Mask fullName client khi viewer là therapist. Staff vẫn thấy full.
 * Therapist có `anonCode` để nhận diện case, không cần full name thật.
 */
export function maskClientForTherapist<T extends Record<string, unknown>>(
  client: T,
  viewerRole: Role | null | undefined,
): T {
  if (canSeeRealIdentity(viewerRole)) return client;
  if (viewerRole === 'therapist') {
    return {
      ...client,
      fullName: maskFullName(client.fullName as string | null | undefined),
      email: null,
    };
  }
  // Client xem self đã được route guard, không tới đây.
  return client;
}
