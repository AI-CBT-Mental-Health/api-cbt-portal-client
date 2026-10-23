/**
 * Schedule tools stub — cho Phase 4 (LLM tool-calling).
 *
 * Phase 1: chi dinh nghia shape + behavior. Implementation that tra ve empty.
 * Phase 4 se fill implementation that (query therapy_sessions thuc, conflict
 * detection, tao proposed session).
 *
 * Phase 4 approach (da chot voi user — Option A heuristic, KHONG LLM):
 *  - getCounselorAvailabilityTool: query `TherapySession` cua counselor
 *    trong dateRange, expand `RecurringRule` thanh busy slots, tra ve
 *    { busy, available } de slot picker chon.
 *  - getClientTimeConstraintsTool: query `TherapySession` cua client trong
 *    dateRange (de tranh trung), lay intake preferred times neu co.
 *  - createProposedSessionTool: insert `TherapySession` voi status='proposed'
 *    (status moi duoc them vao entity enum Phase 4).
 *
 * Phase 4 wiring: `accept` route trong `connectionRequests.routes.ts` goi
 * slotPicker (heuristic) → pickBestSlot() → createProposedSessionTool.
 *
 * LLM tool-calling that (OpenAI function calling format) se duoc add o
 * Phase polish neu can.
 */
import { and, eq, gte, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { type Db } from '../../../../database/db.js';
import {
  recurringRules,
  therapySessions,
} from '../../../../database/drizzle/schema.js';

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

// ─── Helpers ──────────────────────────────────────────────────────

/**
 * Sinh tất cả các ngày trong [startDate, endDate] (inclusive).
 * Trả về Date[] ở 00:00 UTC.
 */
function eachDayInRange(startDate: string, endDate: string): Date[] {
  const out: Date[] = [];
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return out;
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(new Date(d));
  }
  return out;
}

/**
 * Build proposed 50-min slots trong khung giờ làm việc (mặc định 09:00-17:00)
 * cho từng ngày. Bước 30 phút giữa các slot. Sau đó loại bỏ các slot bị busy
 * (overlap với existing sessions) hoặc nằm trong quá khứ.
 */
function buildCandidateSlots(
  dateRange: DateRange,
  busy: BusySlot[],
  now: Date,
  workStartHour: number = 9,
  workEndHour: number = 17,
  durationMin: number = 50,
  stepMin: number = 30,
): AvailableSlot[] {
  const candidates: AvailableSlot[] = [];
  const days = eachDayInRange(dateRange.startDate, dateRange.endDate);
  for (const day of days) {
    for (let h = workStartHour; h < workEndHour; h += 1) {
      for (let m = 0; m < 60; m += stepMin) {
        const start = new Date(day);
        start.setUTCHours(h, m, 0, 0);
        const end = new Date(start.getTime() + durationMin * 60_000);
        if (start.getTime() <= now.getTime()) continue; // quá khứ
        if (end.getUTCHours() > workEndHour) continue; // vượt giờ làm
        // Check overlap với busy
        const overlap = busy.some(
          (b) => !(end <= new Date(b.startAt) || start >= new Date(b.endAt)),
        );
        if (overlap) continue;
        candidates.push({
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          capacity: 1,
        });
      }
    }
  }
  return candidates;
}

// ─── Tools ────────────────────────────────────────────────────────

/**
 * Lay busy slots cua counselor trong [startDate, endDate]:
 *  1. Sessions status scheduled/proposed/in_progress.
 *  2. Recurring rules (weekly/daily/monthly) trong range.
 *
 * Available slots = candidate slots (09-17h moi ngay, step 30p) tru busy.
 *
 * Phase 4: query that tu DB.
 */
export async function getCounselorAvailabilityTool(
  db: Db,
  counselorId: string,
  dateRange: DateRange,
): Promise<{ busy: BusySlot[]; available: AvailableSlot[] }> {
  const rangeStart = new Date(`${dateRange.startDate}T00:00:00.000Z`).toISOString();
  const rangeEnd = new Date(`${dateRange.endDate}T23:59:59.999Z`).toISOString();

  // 1. Existing sessions trong range.
  const sessions = await db
    .select({
      scheduledAt: therapySessions.scheduledAt,
      durationMin: therapySessions.durationMin,
    })
    .from(therapySessions)
    .where(
      and(
        eq(therapySessions.counselorId, counselorId),
        isNotNull(therapySessions.scheduledAt),
        gte(therapySessions.scheduledAt, rangeStart),
        lte(therapySessions.scheduledAt, rangeEnd),
        or(
          eq(therapySessions.status, 'scheduled'),
          eq(therapySessions.status, 'proposed'),
          eq(therapySessions.status, 'in_progress'),
        ),
        isNull(therapySessions.deletedAt),
      ),
    );

  const busy: BusySlot[] = sessions
    .filter((s) => s.scheduledAt != null)
    .map((s) => {
      const startAt = new Date(s.scheduledAt!);
      const endAt = new Date(startAt.getTime() + (s.durationMin || 50) * 60_000);
      return {
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        reason: 'existing_session' as const,
      };
    });

  // 2. Recurring rules — chỉ rule nào gán cho counselor này (qua sessions
  //    trước đó) thì expand. Phase 4 đơn giản: lấy TẤT CẢ active rules vì
  //    seed hiện không có counselorId trên rule. Phase 5+ sẽ scope chặt hơn.
  const rules = await db
    .select({
      byDay: recurringRules.byDay,
      timeOfDay: recurringRules.timeOfDay,
      startDate: recurringRules.startDate,
      endDate: recurringRules.endDate,
    })
    .from(recurringRules)
    .where(
      and(
        isNull(recurringRules.deletedAt),
        or(
          isNull(recurringRules.startDate),
          lte(recurringRules.startDate, dateRange.endDate),
        ),
        or(isNull(recurringRules.endDate), gte(recurringRules.endDate, dateRange.startDate)),
      ),
    );

  for (const rule of rules) {
    const byDay = parseJsonNumberArray(rule.byDay);
    if (!rule.timeOfDay || byDay.length === 0) continue;
    const [hh, mm] = rule.timeOfDay.split(':').map((n) => Number(n));
    if (Number.isNaN(hh) || Number.isNaN(mm)) continue;
    if (hh === undefined || mm === undefined) continue;
    const days = eachDayInRange(dateRange.startDate, dateRange.endDate);
    for (const day of days) {
      const dayOfWeek = day.getUTCDay();
      if (!byDay.includes(dayOfWeek)) continue;
      const start = new Date(day);
      start.setUTCHours(hh, mm, 0, 0);
      const end = new Date(start.getTime() + 50 * 60_000);
      busy.push({
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        reason: 'recurring_rule',
      });
    }
  }

  // 3. Available = candidate slots trong work hours trừ busy.
  const available = buildCandidateSlots(dateRange, busy, new Date());

  return { busy, available };
}

/**
 * Lay cac session da co cua client (de tranh trung lich) + preferred times
 * tu intake (neu co).
 *
 * Phase 4: query that tu DB. Preferred times: tam thoi lay tu
 * `client_profiles.preferred_meeting_times` neu schema co, neu khong thi empty.
 */
export async function getClientTimeConstraintsTool(
  db: Db,
  clientId: string,
): Promise<ClientTimeConstraints> {
  const sessions = await db
    .select({
      scheduledAt: therapySessions.scheduledAt,
      durationMin: therapySessions.durationMin,
    })
    .from(therapySessions)
    .where(
      and(
        eq(therapySessions.clientId, clientId),
        isNotNull(therapySessions.scheduledAt),
        gte(therapySessions.scheduledAt, new Date().toISOString()),
        or(
          eq(therapySessions.status, 'scheduled'),
          eq(therapySessions.status, 'proposed'),
          eq(therapySessions.status, 'in_progress'),
        ),
        isNull(therapySessions.deletedAt),
      ),
    );

  const existingSessions = sessions
    .filter((s) => s.scheduledAt != null)
    .map((s) => {
      const startAt = new Date(s.scheduledAt!);
      const endAt = new Date(startAt.getTime() + (s.durationMin || 50) * 60_000);
      return {
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
      };
    });

  // Preferred times: chưa có schema field riêng → trả empty. Phase 5+ sẽ
  // mở rộng schema nếu cần.
  const preferredTimeRanges: ClientTimeConstraints['preferredTimeRanges'] = [];

  return { clientId, existingSessions, preferredTimeRanges };
}

/**
 * Tao 1 buoi hen draft voi status='proposed'. BE validate:
 *  - counselor/client ton tai.
 *  - Khong trung voi session khac (overlap check).
 *  - status='proposed' (counselor se confirm sau).
 *
 * Returns { sessionId } de caller update connection_request.sessionId.
 */
export async function createProposedSessionTool(
  db: Db,
  draft: ProposedSessionDraft,
): Promise<ProposedSessionResult> {
  const startsAt = new Date(draft.startsAt);
  if (isNaN(startsAt.getTime())) {
    throw new Error('startsAt is invalid');
  }
  const durationMin = Math.max(5, Math.min(480, draft.durationMin || 50));
  const endAt = new Date(startsAt.getTime() + durationMin * 60_000);

  // Overlap check: counselor co session nao overlap voi [startsAt, endAt]?
  const overlap = await countOverlappingSessions(db, {
    column: therapySessions.counselorId,
    value: draft.counselorId,
    startsAtIso: startsAt.toISOString(),
    endAtIso: endAt.toISOString(),
  });
  if (overlap > 0) {
    throw new Error(
      `Counselor ${draft.counselorId} already has a session overlapping ${draft.startsAt}`,
    );
  }

  // Overlap check: client.
  const clientOverlap = await countOverlappingSessions(db, {
    column: therapySessions.clientId,
    value: draft.clientId,
    startsAtIso: startsAt.toISOString(),
    endAtIso: endAt.toISOString(),
  });
  if (clientOverlap > 0) {
    throw new Error(`Client ${draft.clientId} already has a session overlapping ${draft.startsAt}`);
  }

  const id = `ses-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  await db.insert(therapySessions).values({
    id,
    clientId: draft.clientId,
    counselorId: draft.counselorId,
    scheduledAt: startsAt.toISOString(),
    durationMin,
    status: 'proposed',
    type: 'video',
    notes: draft.notes ?? null,
    title: 'Buoi hen lan dau (AI-de xuat)',
    createdAt: now,
    updatedAt: now,
  });

  return {
    sessionId: id,
    counselorId: draft.counselorId,
    clientId: draft.clientId,
    startsAt: startsAt.toISOString(),
    durationMin,
    notes: draft.notes ?? null,
    status: 'proposed',
  };
}

/**
 * Đếm số session của 1 phía (counselor hoặc client) overlap với khoảng
 * `[startsAt, endAt]`.
 *
 * Raw SQL giữ nguyên công thức của bản TypeORM:
 * `NOT (DATEADD(MINUTE, duration_min, scheduled_at) <= :start OR scheduled_at >= :end)`
 * ⇒ overlap khi `scheduled_at < end` VÀ `scheduled_at + duration > start`.
 */
async function countOverlappingSessions(
  db: Db,
  args: {
    column: typeof therapySessions.counselorId;
    value: string;
    startsAtIso: string;
    endAtIso: string;
  },
): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(therapySessions)
    .where(
      and(
        eq(args.column, args.value),
        isNull(therapySessions.deletedAt),
        or(
          eq(therapySessions.status, 'scheduled'),
          eq(therapySessions.status, 'proposed'),
          eq(therapySessions.status, 'in_progress'),
        ),
        sql`NOT (DATEADD(MINUTE, ${therapySessions.durationMin}, ${therapySessions.scheduledAt}) <= ${args.startsAtIso} OR ${therapySessions.scheduledAt} >= ${args.endAtIso})`,
      ),
    );
  return Number(rows[0]?.n ?? 0);
}

/** `ntext` chứa JSON array → number[]; nuốt lỗi parse. */
function parseJsonNumberArray(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((v) => Number(v)).filter((v) => !Number.isNaN(v));
  } catch {
    return [];
  }
}

// ─── Phase 5B: OpenAI function-calling tool schemas ──────────────
//
// `SCHEDULING_TOOLS` được LLM orchestrator gửi xuống Vilao để LLM biết có 3
// tool khả dụng. Mỗi tool wrap OpenAI JSON Schema format (parameters
// phải là JSON Schema object hợp lệ, type='object' với properties/required).
//
// Tool names phải trùng với function name mà LLM sẽ gọi; orchestrator sẽ
// dispatch theo name tới handler tương ứng trong `toolOrchestrator.ts`.

import type { Tool } from '../../../ai/domain/llmClient.js';

/**
 * Tool 1: lấy lịch bận & slot trống của counselor trong khoảng [startDate, endDate].
 */
const getCounselorAvailabilityToolSchema: Tool = {
  type: 'function',
  function: {
    name: 'get_counselor_availability',
    description:
      'Lấy các khung giờ BẬN và TRỐNG của một tham vấn viên trong khoảng thời gian cho trước. ' +
      'Dùng tool này TRƯỚC khi đề xuất lịch hẹn để chắc chắn slot counselor rảnh. ' +
      'Trả về busySlots (đã có buổi hẹn hoặc recurring rule) và availableSlots (09:00-17:00 UTC mỗi ngày, slot 50 phút, bước 30 phút).',
    parameters: {
      type: 'object',
      properties: {
        counselorId: {
          type: 'string',
          description: 'ID của tham vấn viên (ví dụ "demo-therapist").',
        },
        startDate: {
          type: 'string',
          description: 'Ngày bắt đầu, định dạng YYYY-MM-DD (UTC).',
          pattern: '^\\d{4}-\\d{2}-\\d{2}$',
        },
        endDate: {
          type: 'string',
          description: 'Ngày kết thúc (inclusive), định dạng YYYY-MM-DD (UTC).',
          pattern: '^\\d{4}-\\d{2}-\\d{2}$',
        },
      },
      required: ['counselorId', 'startDate', 'endDate'],
      additionalProperties: false,
    },
  },
};

/**
 * Tool 2: lấy buổi hẹn đã có của client (tránh trùng lịch) + preferred times.
 */
const getClientTimeConstraintsToolSchema: Tool = {
  type: 'function',
  function: {
    name: 'get_client_time_constraints',
    description:
      'Lấy các buổi hẹn ĐÃ CÓ của bệnh nhân (scheduled/proposed/in_progress) để tránh đề xuất trùng giờ. ' +
      'preferredTimeRanges có thể rỗng nếu chưa có intake.',
    parameters: {
      type: 'object',
      properties: {
        clientId: {
          type: 'string',
          description: 'ID của bệnh nhân (ví dụ "demo-client").',
        },
      },
      required: ['clientId'],
      additionalProperties: false,
    },
  },
};

/**
 * Tool 3: tạo buổi hẹn draft status='proposed' sau khi LLM đã quyết định slot.
 *
 * Hành động này CÓ SIDE-EFFECT (INSERT vào therapy_sessions). Chỉ gọi khi
 * LLM đã verify slot available qua tool #1 và không conflict client qua
 * tool #2.
 */
const createProposedSessionToolSchema: Tool = {
  type: 'function',
  function: {
    name: 'create_proposed_session',
    description:
      'Tạo một buổi hẹn DRAFT (status=proposed) giữa counselor và client. ' +
      'BE sẽ validate overlap và từ chối nếu trùng lịch. Sau khi tạo, counselor xác nhận hoặc chỉnh sửa trước khi gửi client.',
    parameters: {
      type: 'object',
      properties: {
        counselorId: {
          type: 'string',
          description: 'ID tham vấn viên.',
        },
        clientId: {
          type: 'string',
          description: 'ID bệnh nhân.',
        },
        startsAt: {
          type: 'string',
          description: 'Thời điểm bắt đầu buổi hẹn, ISO 8601 datetime (UTC).',
        },
        durationMin: {
          type: 'integer',
          minimum: 15,
          maximum: 240,
          description: 'Thời lượng buổi hẹn (phút). Mặc định 50.',
        },
        notes: {
          type: 'string',
          description: 'Ghi chú tuỳ chọn cho counselor (tiếng Việt, tối đa 500 ký tự).',
          maxLength: 500,
        },
      },
      required: ['counselorId', 'clientId', 'startsAt', 'durationMin'],
      additionalProperties: false,
    },
  },
};

/**
 * Danh sách tools LLM orchestrator gửi cho Vilao. Thứ tự không quan trọng —
 * LLM tự quyết định gọi cái nào trước.
 */
export const SCHEDULING_TOOLS: Tool[] = [
  getCounselorAvailabilityToolSchema,
  getClientTimeConstraintsToolSchema,
  createProposedSessionToolSchema,
];

/** Map tool name → handler. Orchestrator dùng để dispatch. */
export type ToolName = keyof typeof TOOL_HANDLERS;

/**
 * Tool executor — từ tên tool + JSON args (parsed từ LLM `tool_calls[].function.arguments`),
 * gọi function tương ứng trả về JSON-serializable result.
 *
 * Throw nếu tool name không tồn tại hoặc args invalid — orchestrator sẽ
 * chuyển thành tool error message gửi lại LLM.
 */
export const TOOL_HANDLERS = {
  get_counselor_availability: async (
    db: Db,
    args: { counselorId: string; startDate: string; endDate: string },
  ) => {
    const result = await getCounselorAvailabilityTool(db, args.counselorId, {
      startDate: args.startDate,
      endDate: args.endDate,
    });
    return result;
  },

  get_client_time_constraints: async (
    db: Db,
    args: { clientId: string },
  ) => {
    return await getClientTimeConstraintsTool(db, args.clientId);
  },

  create_proposed_session: async (
    db: Db,
    args: {
      counselorId: string;
      clientId: string;
      startsAt: string;
      durationMin: number;
      notes?: string;
    },
  ) => {
    return await createProposedSessionTool(db, {
      counselorId: args.counselorId,
      clientId: args.clientId,
      startsAt: args.startsAt,
      durationMin: args.durationMin,
      notes: args.notes,
    });
  },
} as const;
