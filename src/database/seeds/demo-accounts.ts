/**
 * 4 tài khoản demo CHUẨN của hệ thống — nguồn sự thật duy nhất.
 *
 * ## Vì sao gom về một file
 *
 * Trước đây `run-seeds.ts` và `seed-users.ts` mỗi nơi tự khai báo danh sách
 * demo account, nên hai script lệch nhau (email, id, role) mà không ai báo
 * lỗi — dev đăng nhập bằng account của script này nhưng dữ liệu seed lại gắn
 * vào user của script kia. Gom về đây để mọi script dùng chung một danh sách.
 *
 * ## Quy ước id
 *
 * User dùng UUID v7 cố định từ `seedUserId`. Nhãn fixture cũ chỉ là đầu vào
 * ánh xạ, không được lưu làm khóa user. Các file seed dùng chung hàm này
 * để giữ nguyên tài khoản và quan hệ khi chạy lại.
 */
import { seedUserId } from '../../core/uuidV7.js';
import type { Role } from '../../config/constants.js';

export interface DemoAccount {
  id: string;
  email: string;
  fullName: string;
  /**
   * Biệt danh hiển thị trong hộp chat. Không phải pháp lý nên có thể đặt
   * bất kỳ — ví dụ client tự chọn 'Bông', tham vấn viên 'Cô Linh'.
   *
   * BẮT BUỘC — mọi user đều phải có biệt danh ngay từ lúc tạo.
   */
  nickname: string;
  /**
   * Mã định danh toàn cục (kiểu handle TikTok). Unique toàn hệ thống — phân
   * biệt hai người trùng biệt danh. Không chứa PII.
   */
  uniqueCode: string;
  role: Role;
  /** Ảnh đại diện lấy từ bộ portrait do `media-generator` sinh sẵn. */
  avatar: string;
}

/** User demo của thân chủ — gắn hồ sơ `client_profiles` của fixture `c-001`. */
export const DEMO_CLIENT_ID = seedUserId('seed-user-c-001');
/** User demo của tham vấn viên — gắn hồ sơ `counselor_profiles` của fixture `t-001`. */
export const DEMO_THERAPIST_ID = seedUserId('seed-t-001');
/** User demo của giám sát viên — gắn hồ sơ `supervisor_profiles` của seed. */
export const DEMO_SUPERVISOR_ID = seedUserId('seed-supervisor-001');
/** User demo của quản trị viên — do `run-seeds.ts` tạo, không thuộc fixture nào. */
export const DEMO_ADMIN_ID = seedUserId('demo-admin');

/**
 * 4 tài khoản demo chuẩn (mật khẩu chung = `SEED_DEMO_PASSWORD`, mặc định `123456`).
 *
 * `fullName` của client/therapist/supervisor khớp với fixture tương ứng để
 * tên hiển thị trên portal trùng với hồ sơ đã seed.
 */
export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    id: DEMO_CLIENT_ID,
    email: 'demo.client@cbt.vn',
    fullName: 'Nguyễn Minh Anh',
    nickname: 'Bông',
    uniqueCode: '@bong-7x3k',
    role: 'client',
    avatar: '/api/v1/media/portraits/portrait-client-1.jpg',
  },
  {
    id: DEMO_THERAPIST_ID,
    email: 'demo.therapist@cbt.vn',
    fullName: 'TS. Trần Thanh Hà',
    nickname: 'Cô Linh',
    uniqueCode: '@co-linh-2m8q',
    role: 'therapist',
    avatar: '/api/v1/media/portraits/portrait-counselor-1.jpg',
  },
  {
    id: DEMO_SUPERVISOR_ID,
    email: 'demo.supervisor@cbt.vn',
    fullName: 'TS. Nguyễn Thu Hà',
    nickname: 'Cô Hà',
    uniqueCode: '@co-ha-5t1v',
    role: 'supervisor',
    avatar: '/api/v1/media/portraits/portrait-counselor-2.jpg',
  },
  {
    id: DEMO_ADMIN_ID,
    email: 'demo.admin@cbt.vn',
    fullName: 'Admin Demo',
    nickname: 'Quản trị viên',
    uniqueCode: '@quan-tri-vn-9k4d',
    role: 'admin',
    avatar: '/api/v1/media/portraits/portrait-client-2.jpg',
  },
];

/** Lấy account demo theo role — dùng khi cần email/id chuẩn của một role. */
export function demoAccountFor(role: Role): DemoAccount {
  const account = DEMO_ACCOUNTS.find((item) => item.role === role);
  if (!account) throw new Error(`Missing demo account for role: ${role}`);
  return account;
}

/** Lấy account demo theo user id — `undefined` nếu id đó không phải account demo. */
export function demoAccountById(id: string): DemoAccount | undefined {
  return DEMO_ACCOUNTS.find((account) => account.id === id);
}
