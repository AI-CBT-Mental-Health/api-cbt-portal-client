/**
 * Slot Picker — heuristic algorithm chọn slot tốt nhất khi counselor accept
 * connection request.
 *
 * Phase 4 approach (da chot voi user — Option A, no LLM):
 *  1. Lay counselor busy slots + available candidates (qua
 *     `getCounselorAvailabilityTool`).
 *  2. Lay client existing sessions (qua `getClientTimeConstraintsTool`).
 *  3. Score available slots theo priority:
 *     - 1000: trung voi `proposedAt` cua client (neu con trong)
 *     - 500: trong preferred time ranges cua client
 *     - 100: trong ngay (hom nay + 1) neu con slot
 *     - 10: gap-to-now nho hon
 *  4. Tra ve slot co score cao nhat, hoặc `null` neu het slot.
 *
 * Phase 5+ co the thay bang LLM tool-calling orchestration (OpenAI
 * function calling) de smart hon. Hien tai giu deterministic de de verify.
 *
 * @file modules/connection-requests/application/slotPicker.ts
 */

import type { DataSource } from 'typeorm';
import {
  getCounselorAvailabilityTool,
  getClientTimeConstraintsTool,
  createProposedSessionTool,
  type AvailableSlot,
  type BusySlot,
  type DateRange,
  type ProposedSessionResult,
} from './tools/scheduleTools.js';

const DEFAULT_HORIZON_DAYS = 14;
const DEFAULT_DURATION_MIN = 50;

/**
 * Build dateRange tu `now`: [today, today + horizonDays].
 */
function defaultDateRange(now: Date, horizonDays: number): DateRange {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + horizonDays);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

/**
 * Tra ve `true` neu 2 khoang thoi gian overlap nhau.
 */
function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return !(aEnd <= bStart || aStart >= bEnd);
}

/**
 * Tinh diem uu tien cho 1 available slot.
 */
function scoreSlot(
  slot: AvailableSlot,
  proposedAt: Date | null,
  preferredRanges: { startTime: string; endTime: string; daysOfWeek: number[] }[],
  now: Date,
): number {
  const slotStart = new Date(slot.startAt);
  let score = 0;

  // Priority 1: trung voi proposedAt (trong tolerance 1 gio).
  if (proposedAt) {
    const diffMs = Math.abs(slotStart.getTime() - proposedAt.getTime());
    if (diffMs < 60 * 60_000) score += 1000;
    else if (diffMs < 3 * 60 * 60_000) score += 200;
  }

  // Priority 2: trong preferred range cua client.
  if (preferredRanges.length > 0) {
    const hh = slotStart.getUTCHours().toString().padStart(2, '0');
    const mm = slotStart.getUTCMinutes().toString().padStart(2, '0');
    const startTime = `${hh}:${mm}`;
    const dayOfWeek = slotStart.getUTCDay();
    const match = preferredRanges.some(
      (p) =>
        p.daysOfWeek.includes(dayOfWeek) &&
        startTime >= p.startTime &&
        startTime <= p.endTime,
    );
    if (match) score += 500;
  }

  // Priority 3: gap-to-now nho hon (slot som hon = tot hon).
  const gapDays = (slotStart.getTime() - now.getTime()) / (24 * 60 * 60_000);
  if (gapDays < 1) score += 100;
  else if (gapDays < 3) score += 60;
  else if (gapDays < 7) score += 30;
  else score += 10;

  return score;
}

/**
 * Result of slot picking.
 */
export interface PickedSlot {
  startsAt: string;
  durationMin: number;
  score: number;
  matchedProposedAt: boolean;
}

/**
 * Pick best slot heuristic.
 *
 * @param dataSource
 * @param options
 * @param options.counselorId - therapist dang accept
 * @param options.clientId - patient
 * @param options.proposedAt - optional: client da de xuat gio cu the
 * @param options.horizonDays - default 14 ngay
 * @param options.durationMin - default 50 phut
 * @returns PickedSlot hoặc null neu counselor het lich
 */
export async function pickBestSlot(
  dataSource: DataSource,
  options: {
    counselorId: string;
    clientId: string;
    proposedAt?: Date | null;
    horizonDays?: number;
    durationMin?: number;
  },
): Promise<PickedSlot | null> {
  const now = new Date();
  const horizonDays = options.horizonDays ?? DEFAULT_HORIZON_DAYS;
  const durationMin = options.durationMin ?? DEFAULT_DURATION_MIN;
  const proposedAt = options.proposedAt ?? null;

  const dateRange = defaultDateRange(now, horizonDays);

  // 1. Lay counselor availability (busy + available).
  const counselorAvail = await getCounselorAvailabilityTool(
    dataSource,
    options.counselorId,
    dateRange,
  );

  // 2. Lay client constraints.
  const clientConstraints = await getClientTimeConstraintsTool(
    dataSource,
    options.clientId,
  );

  // 3. Available = available tu counselor TRU existing sessions cua client.
  const clientExisting = clientConstraints.existingSessions.map((s) => ({
    startAt: new Date(s.startAt),
    endAt: new Date(s.endAt),
  }));

  const candidates: { slot: AvailableSlot; score: number; matched: boolean }[] = [];
  for (const slot of counselorAvail.available) {
    const slotStart = new Date(slot.startAt);
    const slotEnd = new Date(slot.endAt);
    // Loại slot trùng existing session của client.
    const conflict = clientExisting.some((c) => overlaps(slotStart, slotEnd, c.startAt, c.endAt));
    if (conflict) continue;
    // Đảm bảo slot còn trống với busy (đã filter ở tool, nhưng check lại).
    const busy = counselorAvail.busy as BusySlot[];
    const busyConflict = busy.some((b) =>
      overlaps(slotStart, slotEnd, new Date(b.startAt), new Date(b.endAt)),
    );
    if (busyConflict) continue;

    const score = scoreSlot(
      slot,
      proposedAt,
      clientConstraints.preferredTimeRanges,
      now,
    );
    candidates.push({
      slot,
      score,
      matched:
        proposedAt != null && Math.abs(slotStart.getTime() - proposedAt.getTime()) < 60 * 60_000,
    });
  }

  if (candidates.length === 0) return null;

  // 4. Sort theo score desc, neu bang nhau thi slot som hon thang.
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(a.slot.startAt).getTime() - new Date(b.slot.startAt).getTime();
  });

  const best = candidates[0]!;
  return {
    startsAt: best.slot.startAt,
    durationMin,
    score: best.score,
    matchedProposedAt: best.matched,
  };
}

/**
 * Convenience: pick slot + create session proposed. Tra ve session neu
 * thanh cong, `null` neu counselor het lich.
 */
export async function pickAndCreateProposedSession(
  dataSource: DataSource,
  options: {
    counselorId: string;
    clientId: string;
    proposedAt?: Date | null;
    notes?: string;
    horizonDays?: number;
    durationMin?: number;
  },
): Promise<ProposedSessionResult | null> {
  const picked = await pickBestSlot(dataSource, {
    counselorId: options.counselorId,
    clientId: options.clientId,
    proposedAt: options.proposedAt ?? null,
    horizonDays: options.horizonDays,
    durationMin: options.durationMin,
  });
  if (!picked) return null;
  return createProposedSessionTool(dataSource, {
    counselorId: options.counselorId,
    clientId: options.clientId,
    startsAt: picked.startsAt,
    durationMin: picked.durationMin,
    notes: options.notes,
  });
}
