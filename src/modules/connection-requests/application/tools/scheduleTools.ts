/**
 * Schedule tools stub — cho Phase 4 (LLM tool-calling).
 *
 * Phase 1: chi dinh nghia shape + behavior. Implementation that tra ve empty.
 * Phase 4 se fill implementation that (query therapy_sessions thuc, conflict
 * detection, tao proposed session).
 *
 * Tools cung cap cho LLM:
 *  1. get_counselor_availability: counselor ban trong khoang thoi gian nao.
 *  2. get_client_time_constraints: gioi han thoi gian cua client (sessions da co,
 *     preferred times).
 *  3. create_proposed_session: tao 1 buoi hen draft (status='proposed') de
 *     counselor confirm.
 *
 * Phase 4 se goi cac tools nay tu `accept` route qua LLM (openai function
 * calling). Phase 1 chi can khai bao de khong phai refactor sau.
 */
import type { DataSource } from 'typeorm';

export interface DateRange {
  /** ISO date string YYYY-MM-DD. */
  startDate: string;
  /** ISO date string YYYY-MM-DD (inclusive). */
  endDate: string;
}

export interface BusySlot {
  startAt: string;
  endAt: string;
  reason: 'existing_session' | 'recurring_rule' | 'time_off';
}

export interface AvailableSlot {
  startAt: string;
  endAt: string;
  /** Suc chua toi da (default 1). */
  capacity: number;
}

export interface CounselorAvailability {
  counselorId: string;
  dateRange: DateRange;
  busySlots: BusySlot[];
  availableSlots: AvailableSlot[];
}

export interface ClientTimeConstraints {
  clientId: string;
  /** Buoi da co lich (de tranh trung). */
  existingSessions: { startAt: string; endAt: string }[];
  /** Khung gio client prefer (optional, lay tu intake neu co). */
  preferredTimeRanges: { startTime: string; endTime: string; daysOfWeek: number[] }[];
}

export interface ProposedSessionDraft {
  counselorId: string;
  clientId: string;
  startsAt: string;
  durationMin: number;
  notes?: string;
}

export interface ProposedSessionResult {
  sessionId: string;
  counselorId: string;
  clientId: string;
  startsAt: string;
  durationMin: number;
  notes: string | null;
  status: 'proposed';
}

/**
 * Phase 1 stub — tra ve empty. Phase 4 se query `TherapySession` + `RecurringRule`.
 */
export async function getCounselorAvailabilityTool(
  _dataSource: DataSource,
  counselorId: string,
  dateRange: DateRange,
): Promise<{ busy: BusySlot[]; available: AvailableSlot[] }> {
  void _dataSource;
  void counselorId;
  void dateRange;
  return { busy: [], available: [] };
}

/**
 * Phase 1 stub — tra ve empty. Phase 4 se query `TherapySession` + intake prefs.
 */
export async function getClientTimeConstraintsTool(
  _dataSource: DataSource,
  clientId: string,
): Promise<ClientTimeConstraints> {
  void _dataSource;
  return {
    clientId,
    existingSessions: [],
    preferredTimeRanges: [],
  };
}

/**
 * Phase 1 stub — throw. Phase 4 se insert vao `therapy_sessions` voi status='proposed'.
 */
export async function createProposedSessionTool(
  _dataSource: DataSource,
  draft: ProposedSessionDraft,
): Promise<ProposedSessionResult> {
  void _dataSource;
  void draft;
  throw new Error(
    'createProposedSessionTool: chua implement (Phase 4). ' +
      'Yeu cau LLM goi tool nay se duoc fallback ve proposedAt client hoac counselor tu chon.',
  );
}
