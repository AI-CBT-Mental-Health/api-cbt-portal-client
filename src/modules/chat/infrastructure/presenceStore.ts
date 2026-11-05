/**
 * @file presenceStore — trạng thái online/offline của user trong chat (in-memory).
 *
 * ## VÌ SAO IN-MEMORY
 *
 * Presence là dữ liệu "sống" — mất khi restart server là chấp nhận được.
 * Ghi vào DB sẽ tạo write mỗi lần connect/disconnect (và cần cron dọn stale
 * rows) mà không đổi trải nghiệm người dùng. Vì vậy store này là `Map` thuần
 * trong RAM của tiến trình Node.
 *
 * ## MÔ HÌNH
 *
 * Mỗi user có thể có Nhiều socket (nhiều tab / nhiều thiết bị) → đếm số
 * socket đang mở. Chỉ khi số socket về 0 mới coi là offline.
 *
 * `lastSeenAt` là ISO string — dùng để FE hiển thị "Hoạt động X phút trước".
 *
 * ## SINGLETON
 *
 * Module này được import bởi cả `chatSocket.ts` (ghi) và `chat.routes.ts`
 * (đọc) — cả hai phải dùng CHUNG một instance, nên state đặt ở cấp module.
 */

/** 1 entry của user trong store. */
interface PresenceEntry {
  /** Số socket đang mở. */
  sockets: number;
  /** ISO string — lần cuối user còn online. */
  lastSeenAt: string;
}

/** Kết quả trả về cho FE. */
export interface PresenceSnapshot {
  online: boolean;
  /** ISO string — lần cuối user còn online (null nếu chưa từng online). */
  lastSeenAt: string | null;
}

const presenceByUser = new Map<string, PresenceEntry>();

/**
 * Ghi nhận user vừa kết nối socket.
 *
 * @param userId
 */
export function markOnline(userId: string): void {
  if (!userId) return;
  const existing = presenceByUser.get(userId);
  const now = new Date().toISOString();
  if (existing) {
    existing.sockets += 1;
    existing.lastSeenAt = now;
    return;
  }
  presenceByUser.set(userId, { sockets: 1, lastSeenAt: now });
}

/**
 * Ghi nhận 1 socket của user đã đóng.
 *
 * User vẫn online nếu còn socket khác. Khi hết socket cuối → giữ lại
 * `lastSeenAt` để FE hiện "Hoạt động X phút trước".
 *
 * @param userId
 */
export function markOffline(userId: string): void {
  if (!userId) return;
  const existing = presenceByUser.get(userId);
  if (!existing) return;
  existing.sockets = Math.max(0, existing.sockets - 1);
  existing.lastSeenAt = new Date().toISOString();
  if (existing.sockets === 0) {
    existing.lastSeenAt = new Date().toISOString();
  }
}

/**
 * User đang online không?
 *
 * @param userId
 */
export function isOnline(userId: string): boolean {
  const entry = presenceByUser.get(userId);
  return !!entry && entry.sockets > 0;
}

/**
 * Snapshot presence của 1 user.
 *
 * @param userId
 */
export function getPresence(userId: string): PresenceSnapshot {
  const entry = presenceByUser.get(userId);
  if (!entry) return { online: false, lastSeenAt: null };
  return { online: entry.sockets > 0, lastSeenAt: entry.lastSeenAt };
}

/**
 * Xoá toàn bộ state — chỉ dùng cho test.
 */
export function resetPresence(): void {
  presenceByUser.clear();
}
