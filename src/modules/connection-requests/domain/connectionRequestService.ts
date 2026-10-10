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
 *  - Client da co assigned_counselor_id van co the gui request moi (cho phep
 *    "doi counselor"). Server se canh bao UI neu muon.
 */
import type { Role } from '../../../config/constants.js';

export const MAX_PENDING_PER_CLIENT = 3;

export type ConnectionStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'cancelled'
  | 'terminated';

export interface ConnectionRequestLike {
  id: string;
  clientId: string;
  counselorId: string;
  status: ConnectionStatus;
}

export interface CreateRequestInput {
  clientId: string;
  counselorId: string;
  /** So pending hien tai cua client (can dem truoc khi insert). */
  currentPendingCount: number;
  /** Client co counselor hien tai khong (UI canh bao nhe). */
  currentAssignedCounselorId: string | null;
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
 * Client co quyen cancel request khong.
 * Chi nguoi tao (clientId) moi duoc cancel.
 */
export function assertCanCancel(
  request: ConnectionRequestLike,
  actorId: string,
): string | null {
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
