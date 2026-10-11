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
import type { DataSource, Repository } from 'typeorm';
import { In } from 'typeorm';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { ConnectionRequest } from '../../../database/entities/ConnectionRequest.js';
import { ClientProfile } from '../../../database/entities/ClientProfile.js';
import { Alert } from '../../../database/entities/Alert.js';
import { User } from '../../../database/entities/User.js';

/** Default race timeout: 2 hours. */
export const RACE_TIMEOUT_MS = 2 * 60 * 60 * 1000;

export interface CreateRaceInput {
  clientId: string;
  /** Top-3 counselors (sorted by rank, position 1 = top match). */
  top3CounselorIds: string[];
  message?: string | null;
  proposedAt?: Date | null;
}

export interface CreateRaceResult {
  raceGroupId: string;
  expiresAt: Date;
  requests: ConnectionRequest[];
}

export class RaceService {
  private readonly requestRepo: Repository<ConnectionRequest>;
  private readonly userRepo: Repository<User>;
  private readonly clientProfileRepo: Repository<ClientProfile>;
  private readonly alertRepo: Repository<Alert>;
  private readonly audit: AuditService;
  private readonly dataSource: DataSource;

  constructor(dataSource: DataSource) {
    this.dataSource = dataSource;
    this.requestRepo = dataSource.getRepository(ConnectionRequest);
    this.userRepo = dataSource.getRepository(User);
    this.clientProfileRepo = dataSource.getRepository(ClientProfile);
    this.alertRepo = dataSource.getRepository(Alert);
    this.audit = new AuditService(dataSource);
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
    const counselors = await this.userRepo.findBy({ id: In(top3CounselorIds) });
    if (counselors.length !== 3 || counselors.some((c: User) => c.role !== 'therapist')) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Mot hoac nhieu counselor khong ton tai');
    }

    const raceGroupId = randomUUID();
    const expiresAt = new Date(Date.now() + RACE_TIMEOUT_MS);

    // Transaction: 3 rows cung insert
    const requests = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ConnectionRequest);
      return Promise.all(
        top3CounselorIds.map((counselorId, idx) =>
          repo.save(
            repo.create({
              id: this.generateRequestId(),
              clientId,
              counselorId,
              status: 'pending' as const,
              message: message ?? null,
              proposedAt: proposedAt ?? null,
              respondedAt: null,
              declineReason: null,
              sessionId: null,
              raceGroupId,
              raceExpiresAt: expiresAt,
              racePosition: idx + 1,
            }),
          ),
        ),
      );
    });

    // Alerts: 3 cho counselors + 1 cho client
    const client = await this.userRepo.findOne({ where: { id: clientId } });
    await Promise.all([
      ...requests.map((req) =>
        this.createAlert({
          clientId,
          counselorId: req.counselorId,
          type: 'connection_request',
          severity: 'medium',
          title: `${client?.fullName ?? 'Client'} can counselor gấp (race #${raceGroupId.slice(0, 8)})`,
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
        description: `Đang chờ phản hồi trước ${expiresAt.toISOString()}`,
        assignedToId: clientId,
      }),
    ]);

    await this.audit.record({
      actorId: clientId,
      action: 'race_created',
      entity: 'connection_request',
      entityId: raceGroupId,
      metadata: { top3: top3CounselorIds, expiresAt: expiresAt.toISOString() },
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
  }): Promise<{ winner: ConnectionRequest; losers: ConnectionRequest[] }> {
    const { requestId, counselorId } = input;

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ConnectionRequest);

      // Verify winner
      const winner = await repo.findOne({ where: { id: requestId } });
      if (!winner || !winner.raceGroupId) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Request không tồn tại hoặc không thuộc race');
      }
      if (winner.counselorId !== counselorId) {
        throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải counselor của request này');
      }
      if (winner.status !== 'pending') {
        throw new AppError(ERROR_CODES.CONFLICT, `Request đã ở trạng thái ${winner.status}`);
      }

      // Winner: accepted
      winner.status = 'accepted';
      winner.respondedAt = new Date();
      await repo.save(winner);

      // Losers: cancelled
      await repo
        .createQueryBuilder()
        .update(ConnectionRequest)
        .set({ status: 'cancelled' })
        .where('race_group_id = :raceGroupId AND id != :winnerId', {
          raceGroupId: winner.raceGroupId,
          winnerId: winner.id,
        })
        .execute();

      const losers = await repo.find({
        where: { raceGroupId: winner.raceGroupId, status: 'cancelled' },
      });

      // Capture `raceGroupId` non-null vao bien cuc bo de carry type narrowing
      // vao callback cua `losers.map` (TS khong tu narrow trong closure).
      const raceGroupId = winner.raceGroupId;

      // Alerts: 2 race_lost cho losers + 1 connection_accepted cho client
      await Promise.all([
        ...losers.map((loser) =>
          this.createAlert({
            clientId: winner.clientId,
            counselorId: loser.counselorId,
            type: 'race_lost',
            severity: 'low',
            title: `Race #${raceGroupId.slice(0, 8)}: counselor khác đã nhận`,
            description: 'Bạn không cần xử lý yêu cầu này.',
            assignedToId: loser.counselorId,
          }),
        ),
        this.createAlert({
          clientId: winner.clientId,
          counselorId: null,
          type: 'connection_accepted',
          severity: 'medium',
          title: `Đã được kết nối với counselor`,
          description: `Race #${raceGroupId.slice(0, 8)} đã có người nhận.`,
          assignedToId: winner.clientId,
        }),
      ]);

      // Update assigned_counselor_id
      await this.clientProfileRepo.update(
        { userId: winner.clientId },
        { assignedCounselorId: counselorId },
      );

      await this.audit.record({
        actorId: counselorId,
        action: 'race_winner_accepted',
        entity: 'connection_request',
        entityId: winner.raceGroupId,
        metadata: { winnerId: winner.id, losersCount: losers.length, latencySec: 0 },
      });

      return { winner, losers };
    });
  }

  /**
   * Cron: escalate timed-out races.
   * Race voi status=pending + race_expires_at < NOW() -> alert supervisor.
   */
  async escalateTimedOutRaces(): Promise<number> {
    const now = new Date();
    const timedOut = await this.requestRepo
      .createQueryBuilder('r')
      .where('r.raceGroupId IS NOT NULL')
      .andWhere('r.status = :status', { status: 'pending' })
      .andWhere('r.raceExpiresAt < :now', { now })
      .getMany();

    if (timedOut.length === 0) return 0;

    // Group by raceGroupId
    const groups = new Map<string, ConnectionRequest[]>();
    for (const r of timedOut) {
      const gid = r.raceGroupId!;
      if (!groups.has(gid)) groups.set(gid, []);
      groups.get(gid)!.push(r);
    }

    for (const [raceGroupId, requests] of groups) {
      const firstRequest = requests[0]!;
      // 1 alert cho moi supervisor (assignedToId = null de supervisor inbox thấy)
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
   * Supervisor override sau timeout: assign counselor khác hoặc cancel.
   */
  async supervisorOverride(input: {
    raceGroupId: string;
    supervisorId: string;
    action: 'assign' | 'cancel';
    newCounselorId?: string;
  }): Promise<{ action: string; affected: number }> {
    const { raceGroupId, supervisorId, action, newCounselorId } = input;

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ConnectionRequest);
      const raceRows = await repo.find({ where: { raceGroupId } });

      if (raceRows.length === 0) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Race không tồn tại');
      }

      const stillPending = raceRows.filter((r) => r.status === 'pending');
      if (stillPending.length === 0) {
        throw new AppError(ERROR_CODES.CONFLICT, 'Race đã có kết quả (winner đã accept)');
      }

      const clientId = raceRows[0]!.clientId;

      if (action === 'cancel') {
        await repo
          .createQueryBuilder()
          .update(ConnectionRequest)
          .set({ status: 'cancelled' })
          .where('race_group_id = :raceGroupId AND status = :status', {
            raceGroupId,
            status: 'pending',
          })
          .execute();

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
      const newCounselor = await this.userRepo.findOne({ where: { id: newCounselorId } });
      if (!newCounselor || newCounselor.role !== 'therapist') {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Counselor không tồn tại');
      }

      // Cancel all pending trong race
      await repo
        .createQueryBuilder()
        .update(ConnectionRequest)
        .set({ status: 'cancelled' })
        .where('race_group_id = :raceGroupId AND status = :status', {
          raceGroupId,
          status: 'pending',
        })
        .execute();

      // Tao request moi voi new counselor (khong co race_group)
      const newRequest = await repo.save(
        repo.create({
          id: this.generateRequestId(),
          clientId,
          counselorId: newCounselorId,
          status: 'pending' as const,
          message: `Supervisor ${supervisorId} assign sau race timeout`,
          respondedAt: null,
          declineReason: null,
          sessionId: null,
          raceGroupId: null, // khong con race
          raceExpiresAt: null,
          racePosition: null,
        }),
      );

      // Update assigned_counselor_id
      await this.clientProfileRepo.update(
        { userId: clientId },
        { assignedCounselorId: newCounselorId },
      );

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
          newRequestId: newRequest.id,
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
    requests: ConnectionRequest[];
  } | null> {
    const rows = await this.requestRepo.find({
      where: { raceGroupId },
      order: { racePosition: 'ASC' },
    });
    if (rows.length === 0) return null;
    return {
      raceGroupId,
      clientId: rows[0]!.clientId,
      expiresAt: rows[0]!.raceExpiresAt,
      requests: rows,
    };
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private generateRequestId(): string {
    return `cr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
    await this.alertRepo.save(
      this.alertRepo.create({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId: input.clientId,
        counselorId: input.counselorId,
        severity: input.severity,
        type: input.type,
        title: input.title,
        description: input.description,
        triggeredAt: new Date(),
        status: 'pending',
        assignedToId: input.assignedToId,
      }),
    );
  }
}

/** Set dataSource sau khoi tao. */
export function setRaceServiceDataSource(service: RaceService, dataSource: DataSource): void {
  (service as unknown as { dataSource: DataSource }).dataSource = dataSource;
}
