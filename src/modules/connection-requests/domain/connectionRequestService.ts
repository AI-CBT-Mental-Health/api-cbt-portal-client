/**
 * Connection request domain — pure validation logic (không import TypeORM/Express).
 *
 * Tach khoi `presentation/routes` de:
 *  - Test duoc khong can DB.
 *  - Reuse trong background jobs / CLI.
 *
 * Quyết định thiết kế (ADR-001):
 *  - 1 client co the gui nhieu request pending (marketplace style).
 *  - Khi 1 counselor accept → cancel cac pending khac CUNG CLIENT.
 *  - Hard cap 3 pending (open question Q1 user chot '<=3').
 *  - Không tạo lại yêu cầu với counselor đang được phân công hoặc còn yêu cầu mở.
 *  - Sau từ chối: tối đa 2 lần gửi lại, chờ ít nhất 24 giờ sau mỗi quyết định.
 */
import type { Role } from '../../../config/constants.js';

export const MAX_PENDING_PER_CLIENT = 3;

export type ConnectionStatus =
  'pending' | 'approved' | 'awaiting_client' | 'accepted' | 'declined' | 'cancelled' | 'terminated';

/** Ai mở yêu cầu kết nối. */
export type ConnectionOrigin = 'client' | 'supervisor';

export interface ConnectionRequestLike {
  id: string;
  clientId: string;
  counselorId: string;
  status: ConnectionStatus;
  /** Ai mở yêu cầu — `client` tự chọn, `supervisor` đề xuất bác sĩ khác. */
  origin?: ConnectionOrigin;
  /** Giám sát viên đã duyệt (NULL = chưa ai duyệt). */
  reviewedBy?: string | null;
  /** Thời điểm duyệt (NULL = chưa ai duyệt). */
  reviewedAt?: string | null;
}

export interface CreateRequestInput {
  clientId: string;
  counselorId: string;
  /** So pending hien tai cua client (can dem truoc khi insert). */
  currentPendingCount: number;
  /** Client co counselor hien tai khong (UI canh bao nhe). */
  currentAssignedCounselorId: string | null;
  existingRequests?: {
    status: string;
    origin?: string | null;
    respondedAt?: string | null;
    reviewedAt?: string | null;
    createdAt: string;
  }[];
  now?: number;
}

/**
 * Kiem tra co the tao request moi hay khong.
 * Tra ve null neu OK, hoac thong bao loi neu vi pham.
 *
 * Phase 6 hardening:
 *  - Block khi counselor da la assigned_counselor_id cua client (chap nhan
 *    accept flow, hoac supervisor reassign). Tranh client spam request cho
 *    counselor hien tai (UI co the warning, nhung server bat cung).
 *    Neu muon doi counselor: supervisor/admin phai reassign truoc, hoac
 *    client cancel va reconnect qua kenh khac.
 */
export function assertCanCreateRequest(input: CreateRequestInput): string | null {
  if (input.clientId === input.counselorId) {
    return 'Khong the gui yeu cau cho chinh minh';
  }
  if (input.currentAssignedCounselorId === input.counselorId) {
    return `Counselor nay da la counselor hien tai cua ban (${input.counselorId}). Khong can gui yeu cau moi.`;
  }
  const history = input.existingRequests ?? [];
  if (
    history.some((r) => ['pending', 'awaiting_client', 'approved', 'accepted'].includes(r.status))
  ) {
    return 'Bạn đã có yêu cầu đang xử lý hoặc kết nối được duyệt với tham vấn viên này. Vui lòng xem yêu cầu hiện tại.';
  }
  const declined = history.filter((r) => r.status === 'declined' && r.origin !== 'supervisor');
  if (declined.length >= 3) {
    return 'Bạn đã dùng hết 2 lần gửi lại sau từ chối với tham vấn viên này. Hãy trao đổi với giám sát viên hoặc chọn chuyên gia khác.';
  }
  const latestDecline = Math.max(
    0,
    ...declined.map((r) => Date.parse(r.respondedAt || r.reviewedAt || r.createdAt)),
  );
  if (latestDecline && (input.now ?? Date.now()) < latestDecline + 24 * 60 * 60 * 1000) {
    return 'Bạn có thể gửi lại sau 24 giờ kể từ khi yêu cầu bị từ chối. Hãy xem lý do từ chối trước khi gửi lại.';
  }
  if (input.currentPendingCount >= MAX_PENDING_PER_CLIENT) {
    return `Ban da co ${input.currentPendingCount} yeu cau dang cho phan hoi (toi da ${MAX_PENDING_PER_CLIENT})`;
  }
  return null;
}

/**
 * Counselor co quyen accept/decline request khong.
 * Chi counselor trong request moi duoc accept.
 */
export function assertCanRespond(
  request: ConnectionRequestLike,
  actorId: string,
  action: 'accept' | 'decline',
): string | null {
  if (request.counselorId !== actorId) {
    return `Chi counselor trong yeu cau moi duoc ${action}`;
  }
  if (request.status !== 'pending') {
    return `Yeu cau khong o trang thai pending (hien tai: ${request.status})`;
  }
  return null;
}

/**
 * Phase D — Supervisor duyet yeu cau ket noi.
 *
 * ## Vì sao cần rule riêng
 *
 * Truoc Phase D, bac si tu `accept` yeu cau cua client — viec gan chuyen vien
 * bi trao cho bac si, dung khi ai cung lam duoc. Bai toan lam sang vai
 * giang Vien (counselor) khong co chuyen nghiep lam sang con ro. Bay gio
 * supervisor la nguoi QUYET DINH bai toan phan cong, dua tren ho so danh gia
 * (PHQ-9 / GAD-7) va chuyen mon cua bai toan.
 *
 * ## Quy tac
 *
 * 1. Chi `supervisor` / `admin` duoc duyet.
 * 2. Chi duoc duyet request dang `pending` — request da qua `approved` /
 *    `declined` / `awaiting_client` thi khong duyet lai duoc (tranh 2 nguoi
 *    cung quyet dinh cho 1 yeu cau).
 * 3. CHI DUOC DUET MOT LAN — `reviewed_at` khac NULL la da duoc review, cho
 *    du la trang thai `pending` (trung hop supervisor A duyet roi rollback
 *    thu cong trong DB) thi cung chan.
 *
 * @param request - yeu cau can duyet
 * @param actor - thong tin nguoi thuc hien
 * @returns `null` neu OK, hoac thong bao loi
 */
export function assertCanSupervisorReview(
  request: ConnectionRequestLike,
  actor: { id: string; role: 'client' | 'therapist' | 'supervisor' | 'admin' },
): string | null {
  if (actor.role !== 'supervisor' && actor.role !== 'admin') {
    return 'Chi giám sát viên hoặc admin mới duyệt được yêu cầu kết nối';
  }
  if (request.status !== 'pending') {
    return `Yêu cầu không ở trạng thái chờ duyệt (hiện tại: ${request.status})`;
  }
  if (request.reviewedAt != null) {
    return 'Yêu cầu này đã được duyệt trước đó — mỗi yêu cầu chỉ duyệt một lần';
  }
  return null;
}

/**
 * Phase D — Client xác nhận đề xuất của supervisor.
 *
 * Yêu cầu do supervisor đề xuất (`origin='supervisor'`) ở trạng thái
 * `awaiting_client` chờ client đồng ý. Client KHÔNG được tự duyệt request
 * `origin='client'` — nếu không, luồng duyệt của supervisor coi như không
 * tồn tại.
 */
export function assertCanClientAcceptSuggestion(
  request: ConnectionRequestLike,
  actorId: string,
): string | null {
  if (request.clientId !== actorId) {
    return 'Chỉ người gửi yêu cầu mới xác nhận được đề xuất';
  }
  if (request.status !== 'awaiting_client') {
    return `Yêu cầu không ở trạng thái chờ client xác nhận (hiện tại: ${request.status})`;
  }
  if (request.origin !== 'supervisor') {
    return 'Yêu cầu này không phải đề xuất từ giám sát viên';
  }
  return null;
}

/**
 * Phase D — Client tu choi de xuat cua supervisor.
 *
 * Client khong duoc "tu choi" request cua chinh minh o trang thai
 * `pending` — do `assertCanCancel` lo. Rieng de xuat supervisor thi client
 * duoc tu choi va chuyen request sang `cancelled`.
 */
export function assertCanClientRejectSuggestion(
  request: ConnectionRequestLike,
  actorId: string,
): string | null {
  if (request.clientId !== actorId) {
    return 'Chỉ người gửi yêu cầu mới từ chối được đề xuất';
  }
  if (request.status !== 'awaiting_client') {
    return `Yêu cầu không ở trạng thái chờ client xác nhận (hiện tại: ${request.status})`;
  }
  if (request.origin !== 'supervisor') {
    return 'Yêu cầu này không phải đề xuất từ giám sát viên';
  }
  return null;
}

/**
 * Phase D — Chan duong cua: bac si KHONG duoc tu nhan client.
 *
 * Viec gan bai toan la quyet dinh cua supervisor. Neu bai toan tu `accept`,
 * kenh duyet bi bo qua hoan toan va `client_profiles.assigned_counselor_id`
 * bi ghi truc tiep boi bac si — dung thu muc tieu cua Phase D.
 */
export function assertCounselorCannotSelfAccept(
  actorRole: 'client' | 'therapist' | 'supervisor' | 'admin',
): string | null {
  if (actorRole === 'therapist') {
    return 'Bác sĩ không thể tự nhận bệnh nhân. Yêu cầu phải được giám sát viên duyệt trước.';
  }
  return null;
}

/**
 * Client co quyen cancel request khong.
 * Chi nguoi tao (clientId) moi duoc cancel.
 */
export function assertCanCancel(request: ConnectionRequestLike, actorId: string): string | null {
  if (request.clientId !== actorId) {
    return 'Chi nguoi gui yeu cau moi duoc huy';
  }
  if (request.status !== 'pending') {
    return `Yeu cau khong o trang thai pending (hien tai: ${request.status})`;
  }
  return null;
}

/**
 * Kiem tra 1 actor (client hoac therapist) co quyen terminate request ACCEPTED hay khong.
 *
 * Quy tac (Phase 11):
 *  - Request phai o trang thai 'accepted' moi terminate duoc.
 *  - Client chi terminate duoc request cua chinh minh (clientId === actorId).
 *  - Therapist (counselor) chi terminate duoc request den chinh minh (counselorId === actorId).
 *  - Tra ve null neu OK, message loi neu khong.
 */
export function assertCanTerminate(
  request: ConnectionRequestLike,
  actorId: string,
  actorRole: 'client' | 'therapist' | 'supervisor' | 'admin',
): string | null {
  if (request.status !== 'accepted') {
    return `Yeu cau phai o trang thai accepted de terminate (hien tai: ${request.status})`;
  }
  if (actorRole === 'client' && request.clientId !== actorId) {
    return 'Chi nguoi gui yeu cau moi duoc terminate';
  }
  if (
    (actorRole === 'therapist' || actorRole === 'supervisor' || actorRole === 'admin') &&
    request.counselorId !== actorId
  ) {
    return 'Chi counselor trong yeu cau moi duoc terminate';
  }
  return null;
}

/**
 * Sinh ID cho connection request: prefix `cr-` theo pattern entity.
 */
export function generateConnectionRequestId(): string {
  return `cr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Lay role tu req.user — helper de khong phai truyen tuple. */
export function getRole(role: Role): Role {
  return role;
}
