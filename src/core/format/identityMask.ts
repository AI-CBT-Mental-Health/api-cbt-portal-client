/**
 * Helper mask danh tính tham vấn viên và client cho response trả về client.
 *
 * ## Chính sách hiển thị hồ sơ tham vấn viên
 *
 * | Người xem | Họ tên | Email/Phone | Avatar | Vị trí | Ghi chú |
 * | --- | --- | --- | --- | --- | --- |
 * | admin / supervisor / therapist | đầy đủ | đầy đủ | đầy đủ | đầy đủ | nội bộ cần dữ liệu thật để vận hành |
 * | client | mask | `null` | `null` | chỉ thành phố | client ↔ therapist chỉ liên lạc qua chat nội bộ |
 * | anonymous (khách) | đầy đủ | `null` | đầy đủ | chỉ thành phố | trang marketing công khai, không lộ liên hệ |
 *
 * Trước đây chỉ admin/supervisor thấy full nên chính therapist xem hồ sơ của
 * mình (hoặc đồng nghiệp) cũng bị mask — form sửa hồ sơ mất email. Nay
 * **chỉ client** bị giới hạn thông tin.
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
  const parts = trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

/**
 * Admin/supervisor là nhóm duy nhất thấy **danh tính thật của client**.
 *
 * Therapist vẫn thấy client qua `anonCode` + tên đã mask (bảo vệ ẩn danh
 * người bệnh), nên không được tính vào đây.
 */
export function canSeeRealIdentity(role: Role | null | undefined): boolean {
  return role === 'admin' || role === 'supervisor';
}

/**
 * Nhóm thấy **đầy đủ hồ sơ tham vấn viên** (họ tên, email, điện thoại, avatar,
 * địa chỉ, thời gian phản hồi).
 *
 * Chỉ client (và khách chưa đăng nhập) bị giới hạn.
 */
export function canSeeFullCounselorProfile(role: Role | null | undefined): boolean {
  return role === 'admin' || role === 'supervisor' || role === 'therapist';
}

/**
 * Có phải mask hồ sơ tham vấn viên cho người xem này không.
 *
 * Client luôn bị mask; therapist (kể cả xem đồng nghiệp), admin, supervisor
 * thấy đầy đủ; khách chưa đăng nhập bị ẩn thông tin liên hệ.
 */
export function shouldMaskCounselor(viewerRole: Role | null | undefined): boolean {
  if (viewerRole === 'client') return true;
  return !viewerRole;
}

/**
 * Áp dụng mask trên 1 counselor object theo audience.
 *
 * @param counselor - shape từ `toPublicCounselor` (fullName, avatar, email,
 *   phone, responseTime, location, ...).
 * @param viewerRole - role của người gọi API, hoặc null nếu anonymous.
 */
export function maskCounselorForAudience<T extends Record<string, unknown>>(
  counselor: T,
  viewerRole: Role | null | undefined,
): T {
  if (!shouldMaskCounselor(viewerRole)) return counselor;

  const hiddenContact = {
    ...counselor,
    email: null,
    phone: null,
    // Địa chỉ đầy đủ là dữ liệu nhạy cảm — chỉ giữ thành phố.
    location: onlyCity(counselor.location as string | null | undefined),
  };

  // Client: ẩn thêm họ tên + avatar + thời gian phản hồi (chống reverse image
  // search và suy ra múi giờ/lịch làm việc).
  if (viewerRole === 'client') {
    return {
      ...hiddenContact,
      fullName: maskFullName(counselor.fullName as string | null | undefined),
      avatar: null,
      responseTime: null,
    };
  }

  // Anonymous (trang marketing công khai): giữ họ tên/avatar để hồ sơ hiển thị
  // đúng, chỉ ẩn thông tin liên hệ.
  return hiddenContact;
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
