/**
 * RaceService — Q1 D+ race group logic.
 *
 * ADR-002 §3.1:
 * - createRace: client tao 3 request toi top-3 counselors (same raceGroupId).
 * - acceptRaceWinner: 1 counselor accept -> 2 losers auto-cancel, 2 race_lost alerts.
 * - escalateTimedOutRaces: cron check race_expires_at < NOW() -> alert supervisor.
 * - supervisorOverride: supervisor assign manually sau timeout.
 *
 * Audit trail day du cho moi state change.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne } from 'drizzle-orm';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { type Db } from '../../../database/db.js';
import {
  alerts,
  clientProfiles,
  connectionRequests,
  users,
} from '../../../database/drizzle/schema.js';

/** Default race timeout: 2 hours. */
export const RACE_TIMEOUT_MS = 2 * 60 * 60 * 1000;

export interface CreateRaceInput {
  clientId: string;
  /** Top-3 counselors (sorted by rank, position 1 = top match). */
  top3CounselorIds: string[];
  message?: string | null;
  proposedAt?: Date | null;
}

/** Row connection request — shape tương đương entity `ConnectionRequest`. */
export interface ConnectionRequestRecord {
  id: string;
  clientId: string;
  counselorId: string;
  status: string;
  message: string | null;
  proposedAt: string | null;
  respondedAt: string | null;
  declineReason: string | null;
  sessionId: string | null;
  raceGroupId: string | null;
  raceExpiresAt: string | null;
  racePosition: number | null;
  terminateReason: string | null;
  terminatedBy: string | null;
  createdAt: string;
}

export interface CreateRaceResult {
  raceGroupId: string;
  expiresAt: Date;
  requests: ConnectionRequestRecord[];
}

export class RaceService {
  private readonly db: Db;
  private readonly audit: AuditService;

  constructor(db: Db) {
    this.db = db;
    this.audit = new AuditService(db);
  }

  /**
   * Tao 3 request cung raceGroupId.
   * Validation: 3 counselors phai ton tai + role=therapist + distinct.
   * Atomic: transaction de 3 rows cung insert hoac cung fail.
   */
  async createRace(input: CreateRaceInput): Promise<CreateRaceResult> {
    const { clientId, top3CounselorIds, message, proposedAt } = input;

    // Validation
    if (top3CounselorIds.length !== 3) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Race can dung 3 counselors');
    }
    const distinct = new Set(top3CounselorIds);
    if (distinct.size !== 3) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, '3 counselors phai distinct');
    }

    // Verify counselors ton tai + role=therapist
    const counselorRows = await this.db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(and(inArray(users.id, top3CounselorIds), isNull(users.deletedAt)));
    const found = counselorRows.filter((c) => c.role === 'therapist');
    if (found.length !== 3) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Mot hoac nhieu counselor khong ton tai');
    }

    const raceGroupId = randomUUID();
    const expiresAt = new Date(Date.now() + RACE_TIMEOUT_MS);
    const expiresAtIso = expiresAt.toISOString();
    const now = new Date().toISOString();

    // Transaction: 3 rows cung insert
    const requests = await this.db.transaction(async (tx) => {
      await tx
        .insert(connectionRequests)
        .values(
          top3CounselorIds.map((counselorId, idx) => ({
            id: this.generateRequestId(),
            clientId,
            counselorId,
            status: 'pending',
            message: message ?? null,
            proposedAt: proposedAt ? proposedAt.toISOString() : null,
            respondedAt: null,
            declineReason: null,
            sessionId: null,
            raceGroupId,
            raceExpiresAt: expiresAtIso,
            racePosition: idx + 1,
            createdAt: now,
            updatedAt: now,
          })),
        );

      const rows = await tx
        .select()
        .from(connectionRequests)
        .where(eq(connectionRequests.raceGroupId, raceGroupId));

      return rows.map(mapRequest);
    });

    // Alerts: 3 cho counselors + 1 cho client
    const client = await this.findUserFullName(clientId);
    await Promise.all([
      ...requests.map((req) =>
        this.createAlert({
          clientId,
          counselorId: req.counselorId,
          type: 'connection_request',
          severity: 'medium',
          title: `${client ?? 'Client'} can counselor gấp (race #${raceGroupId.slice(0, 8)})`,
          description: message ?? null,
          assignedToId: req.counselorId,
        }),
      ),
      this.createAlert({
        clientId,
        counselorId: null,
        type: 'race_created',
        severity: 'low',
        title: `Đã gửi yêu cầu tới 3 counselor (race)`,
        description: `Đang chờ phản hồi trước ${expiresAtIso}`,
        assignedToId: clientId,
      }),
    ]);

    await this.audit.record({
      actorId: clientId,
      action: 'race_created',
      entity: 'connection_request',
      entityId: raceGroupId,
      metadata: { top3: top3CounselorIds, expiresAt: expiresAtIso },
    });

    return { raceGroupId, expiresAt, requests };
  }

  /**
   * Counselor accept winner.
   * Transaction: 1 winner accepted + 2 losers cancelled + alert 2 losers.
   */
  async acceptRaceWinner(input: {
    requestId: string;
    counselorId: string;
  }): Promise<{ winner: ConnectionRequestRecord; losers: ConnectionRequestRecord[] }> {
    const { requestId, counselorId } = input;

    return this.db.transaction(async (tx) => {
      // Verify winner
      const winnerRows = await tx
        .select()
        .top(1)
        .from(connectionRequests)
        .where(eq(connectionRequests.id, requestId));
      const winnerRow = winnerRows[0];
      if (!winnerRow || !winnerRow.raceGroupId) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Request không tồn tại hoặc không thuộc race');
      }
      if (winnerRow.counselorId !== counselorId) {
        throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải counselor của request này');
      }
      if (winnerRow.status !== 'pending') {
        throw new AppError(ERROR_CODES.CONFLICT, `Request đã ở trạng thái ${winnerRow.status}`);
      }

      const now = new Date().toISOString();

      // Winner: accepted
      await tx
        .update(connectionRequests)
        .set({ status: 'accepted', respondedAt: now, updatedAt: now })
        .where(eq(connectionRequests.id, requestId));

      // Losers: cancelled
      await tx
        .update(connectionRequests)
        .set({ status: 'cancelled', updatedAt: now })
        .where(
          and(
            eq(connectionRequests.raceGroupId, winnerRow.raceGroupId),
            ne(connectionRequests.id, requestId),
          ),
        );

      const loserRows = await tx
        .select()
        .from(connectionRequests)
        .where(
          and(
            eq(connectionRequests.raceGroupId, winnerRow.raceGroupId),
            eq(connectionRequests.status, 'cancelled'),
          ),
        );

      // Capture `raceGroupId` non-null vao bien cuc bo de carry type narrowing
      // vao callback cua `losers.map` (TS khong tu narrow trong closure).
      const raceGroupId = winnerRow.raceGroupId;

      // Alerts: 2 race_lost cho losers + 1 connection_accepted cho client
      await Promise.all([
        ...loserRows.map((loser) =>
          this.createAlert({
            clientId: winnerRow.clientId,
            counselorId: loser.counselorId,
            type: 'race_lost',
            severity: 'low',
            title: `Race #${raceGroupId.slice(0, 8)}: counselor khác đã nhận`,
            description: 'Bạn không cần xử lý yêu cầu này.',
            assignedToId: loser.counselorId,
          }),
        ),
        this.createAlert({
          clientId: winnerRow.clientId,
          counselorId: null,
          type: 'connection_accepted',
          severity: 'medium',
          title: `Đã được kết nối với counselor`,
          description: `Race #${raceGroupId.slice(0, 8)} đã có người nhận.`,
          assignedToId: winnerRow.clientId,
        }),
      ]);

      // Update assigned_counselor_id
      await tx
        .update(clientProfiles)
        .set({ assignedCounselorId: counselorId, updatedAt: now })
        .where(eq(clientProfiles.userId, winnerRow.clientId));

      await this.audit.record({
        actorId: counselorId,
        action: 'race_winner_accepted',
        entity: 'connection_request',
        entityId: raceGroupId,
        metadata: { winnerId: winnerRow.id, losersCount: loserRows.length, latencySec: 0 },
      });

      return {
        winner: mapRequest({ ...winnerRow, status: 'accepted', respondedAt: now }),
        losers: loserRows.map(mapRequest),
      };
    });
  }

  /**
   * Cron: escalate timed-out races.
   * Race voi status=pending + race_expires_at < NOW() -> alert supervisor.
   */
  async escalateTimedOutRaces(): Promise<number> {
    const now = new Date().toISOString();
    const timedOut = await this.db
      .select()
      .from(connectionRequests)
      .where(
        and(
          isNotNull(connectionRequests.raceGroupId),
          eq(connectionRequests.status, 'pending'),
          isNotNull(connectionRequests.raceExpiresAt),
          lt(connectionRequests.raceExpiresAt, now),
        ),
      );

    if (timedOut.length === 0) return 0;

    // Group by raceGroupId
    const groups = new Map<string, typeof timedOut>();
    for (const r of timedOut) {
      const gid = r.raceGroupId!;
      if (!groups.has(gid)) groups.set(gid, []);
      groups.get(gid)!.push(r);
    }

    for (const [raceGroupId, requests] of groups) {
      const firstRequest = requests[0]!;
      // 1 alert cho moi supervisor (assignedToId = null de supervisor inbox thay)
      await this.createAlert({
        clientId: firstRequest.clientId,
        counselorId: null,
        type: 'race_timeout_escalate',
        severity: 'high',
        title: `Race #${raceGroupId.slice(0, 8)} timeout - cần supervisor xử lý`,
        description: `${requests.length} counselors không phản hồi trong 2h. Cần assign thủ công hoặc cancel.`,
        assignedToId: null, // supervisor inbox
      });

      await this.audit.record({
        actorId: null,
        action: 'race_timeout_escalated',
        entity: 'connection_request',
        entityId: raceGroupId,
        metadata: { clientId: firstRequest.clientId, requestCount: requests.length },
      });
    }

    return timedOut.length;
  }

  /**
   * Supervisor override sau timeout: assign counselor khac hoac cancel.
   */
  async supervisorOverride(input: {
    raceGroupId: string;
    supervisorId: string;
    action: 'assign' | 'cancel';
    newCounselorId?: string;
  }): Promise<{ action: string; affected: number }> {
    const { raceGroupId, supervisorId, action, newCounselorId } = input;

    return this.db.transaction(async (tx) => {
      const raceRows = await tx
        .select()
        .from(connectionRequests)
        .where(eq(connectionRequests.raceGroupId, raceGroupId));

      if (raceRows.length === 0) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Race không tồn tại');
      }

      const stillPending = raceRows.filter((r) => r.status === 'pending');
      if (stillPending.length === 0) {
        throw new AppError(ERROR_CODES.CONFLICT, 'Race đã có kết quả (winner đã accept)');
      }

      const clientId = raceRows[0]!.clientId;
      const now = new Date().toISOString();

      if (action === 'cancel') {
        await tx
          .update(connectionRequests)
          .set({ status: 'cancelled', updatedAt: now })
          .where(
            and(
              eq(connectionRequests.raceGroupId, raceGroupId),
              eq(connectionRequests.status, 'pending'),
            ),
          );

        // Alert client
        await this.createAlert({
          clientId,
          counselorId: null,
          type: 'race_cancelled',
          severity: 'medium',
          title: `Race #${raceGroupId.slice(0, 8)} đã bị hủy`,
          description: 'Supervisor đã hủy race này. Vui lòng thử lại sau.',
          assignedToId: clientId,
        });

        await this.audit.record({
          actorId: supervisorId,
          action: 'race_supervisor_override',
          entity: 'connection_request',
          entityId: raceGroupId,
          metadata: { subAction: 'cancel', affected: stillPending.length },
        });

        return { action: 'cancel', affected: stillPending.length };
      }

      // action === 'assign'
      if (!newCounselorId) {
        throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'newCounselorId required cho action=assign');
      }
      const newCounselorRows = await tx
        .select({ id: users.id, role: users.role })
        .top(1)
        .from(users)
        .where(and(eq(users.id, newCounselorId), isNull(users.deletedAt)));
      const newCounselor = newCounselorRows[0];
      if (!newCounselor || newCounselor.role !== 'therapist') {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Counselor không tồn tại');
      }

      // Cancel all pending trong race
      await tx
        .update(connectionRequests)
        .set({ status: 'cancelled', updatedAt: now })
        .where(
          and(
            eq(connectionRequests.raceGroupId, raceGroupId),
            eq(connectionRequests.status, 'pending'),
          ),
        );

      // Tao request moi voi new counselor (khong co race_group)
      const newRequestId = this.generateRequestId();
      await tx.insert(connectionRequests).values({
        id: newRequestId,
        clientId,
        counselorId: newCounselorId,
        status: 'pending',
        message: `Supervisor ${supervisorId} assign sau race timeout`,
        proposedAt: null,
        respondedAt: null,
        declineReason: null,
        sessionId: null,
        raceGroupId: null, // khong con race
        raceExpiresAt: null,
        racePosition: null,
        createdAt: now,
        updatedAt: now,
      });

      // Update assigned_counselor_id
      await tx
        .update(clientProfiles)
        .set({ assignedCounselorId: newCounselorId, updatedAt: now })
        .where(eq(clientProfiles.userId, clientId));

      // Alert new counselor
      await this.createAlert({
        clientId,
        counselorId: newCounselorId,
        type: 'connection_request',
        severity: 'medium',
        title: `Supervisor assign bệnh nhân sau race timeout`,
        description: 'Bạn có thể accept hoặc decline.',
        assignedToId: newCounselorId,
      });

      await this.audit.record({
        actorId: supervisorId,
        action: 'race_supervisor_override',
        entity: 'connection_request',
        entityId: raceGroupId,
        metadata: {
          subAction: 'assign',
          newCounselorId,
          cancelledCount: stillPending.length,
          newRequestId,
        },
      });

      return { action: 'assign', affected: 1 };
    });
  }

  /** Get race state by groupId. */
  async getRace(raceGroupId: string): Promise<{
    raceGroupId: string;
    clientId: string;
    expiresAt: Date | null;
    requests: ConnectionRequestRecord[];
  } | null> {
    const rows = await this.db
      .select()
      .from(connectionRequests)
      .where(eq(connectionRequests.raceGroupId, raceGroupId))
      .orderBy(asc(connectionRequests.racePosition));
    if (rows.length === 0) return null;
    const first = rows[0]!;
    return {
      raceGroupId,
      clientId: first.clientId,
      expiresAt: first.raceExpiresAt ? new Date(first.raceExpiresAt) : null,
      requests: rows.map(mapRequest),
    };
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private generateRequestId(): string {
    return `cr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  private async findUserFullName(userId: string): Promise<string | null> {
    const rows = await this.db
      .select({ fullName: users.fullName })
      .top(1)
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    return rows[0]?.fullName ?? null;
  }

  private async createAlert(input: {
    clientId: string;
    counselorId: string | null;
    type: string;
    severity: 'low' | 'medium' | 'high';
    title: string;
    description: string | null;
    assignedToId: string | null;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.db.insert(alerts).values({
      id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      clientId: input.clientId,
      counselorId: input.counselorId,
      severity: input.severity,
      type: input.type,
      title: input.title,
      description: input.description,
      triggeredAt: now,
      status: 'pending',
      assignedTo: input.assignedToId,
      createdAt: now,
      updatedAt: now,
    });
  }
}

function mapRequest(row: typeof connectionRequests.$inferSelect): ConnectionRequestRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    counselorId: row.counselorId,
    status: row.status,
    message: row.message ?? null,
    proposedAt: row.proposedAt ?? null,
    respondedAt: row.respondedAt ?? null,
    declineReason: row.declineReason ?? null,
    sessionId: row.sessionId ?? null,
    raceGroupId: row.raceGroupId ?? null,
    raceExpiresAt: row.raceExpiresAt ?? null,
    racePosition: row.racePosition ?? null,
    terminateReason: row.terminateReason ?? null,
    terminatedBy: row.terminatedBy ?? null,
    createdAt: row.createdAt,
  };
}
