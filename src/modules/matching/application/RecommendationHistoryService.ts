/**
 * Đọc lịch sử gợi ý AI (recommendation runs/choices) bằng Drizzle.
 *
 * Contract dùng chung với connection-requests:
 *  - `findChoice({...})` trả `{ run, choice }` hoặc ném `AppError`.
 *  - `listByClient(clientId, page, limit)` trả run mới nhất trước, mỗi run kèm
 *    choices đã parse `profileSnapshot`.
 */
import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import {
  clientIntakes,
  recommendationChoices,
  recommendationRuns,
} from '../../../database/drizzle/schema.js';

export type RecommendationRunRow = typeof recommendationRuns.$inferSelect;
export type RecommendationChoiceRow = typeof recommendationChoices.$inferSelect;

export interface FindChoiceInput {
  clientId: string;
  recommendationRunId: string;
  counselorId: string;
  /** Khi có: run/intake phải khớp phiên bản này. */
  intakeVersionId?: string | null;
  /** true → chỉ chấp nhận run đã `ready` và thuộc phiên bản truyền vào. */
  requireCurrent?: boolean;
}

export interface FindChoiceResult {
  run: RecommendationRunRow;
  choice: RecommendationChoiceRow;
}

export interface RecommendationChoiceView extends Omit<RecommendationChoiceRow, 'profileSnapshot'> {
  profileSnapshot: unknown;
}

export interface RecommendationRunView extends RecommendationRunRow {
  choices: RecommendationChoiceView[];
}

export interface ListByClientResult {
  runs: RecommendationRunView[];
  total: number;
  page: number;
  limit: number;
}

export interface SaveRunCounselor {
  id: string;
  specialty?: string[];
  aiExplanation: string;
}

export interface SaveRunInput {
  clientId: string;
  intakeVersionId: string;
  status: string;
  specialtyNeeded: string[];
  counselors: SaveRunCounselor[];
}

export interface SaveRunResult {
  recommendationRunId: string;
  intakeVersionId: string;
}

function parseSnapshot(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export class RecommendationHistoryService {
  constructor(private readonly db: Db) {}

  /**
   * Lưu một lượt gợi ý và các lựa chọn đã xếp hạng (snapshot bất biến).
   *
   * Chạy trong transaction: kiểm tra `intakeVersionId` vẫn là phiên bản active
   * của client trước khi ghi run; run và choices ghi cùng lúc hoặc không gì cả.
   */
  async saveRun(input: SaveRunInput): Promise<SaveRunResult> {
    if (input.counselors.length > 3) {
      throw new AppError('VALIDATION_ERROR', 'Chỉ lưu tối đa 3 lựa chọn tham vấn viên');
    }
    const seen = new Set<string>();
    for (const counselor of input.counselors) {
      if (seen.has(counselor.id)) {
        throw new AppError('VALIDATION_ERROR', 'Lựa chọn tham vấn viên bị trùng');
      }
      seen.add(counselor.id);
    }

    const recommendationRunId = `rr-${randomUUID()}`;
    await this.db.transaction(async (tx) => {
      const currentRows = await tx
        .select({ versionId: clientIntakes.versionId })
        .top(1)
        .from(clientIntakes)
        .where(and(eq(clientIntakes.clientId, input.clientId), isNull(clientIntakes.deletedAt)));
      if (currentRows[0]?.versionId !== input.intakeVersionId) {
        throw new AppError('CONFLICT', 'Phiên bản đánh giá không còn hiện hành');
      }

      await tx.insert(recommendationRuns).values({
        id: recommendationRunId,
        clientId: input.clientId,
        intakeVersionId: input.intakeVersionId,
        status: input.status,
        specialtyNeeded: JSON.stringify(input.specialtyNeeded),
      });

      if (input.counselors.length > 0) {
        await tx.insert(recommendationChoices).values(
          input.counselors.map((counselor, index) => ({
            id: `rc-${randomUUID()}`,
            runId: recommendationRunId,
            counselorId: counselor.id,
            rank: index + 1,
            explanation: counselor.aiExplanation,
            profileSnapshot: JSON.stringify(counselor),
          })),
        );
      }
    });

    return { recommendationRunId, intakeVersionId: input.intakeVersionId };
  }

  async findChoice(input: FindChoiceInput): Promise<FindChoiceResult> {
    const runRows = await this.db
      .select()
      .top(1)
      .from(recommendationRuns)
      .where(
        and(
          eq(recommendationRuns.id, input.recommendationRunId),
          eq(recommendationRuns.clientId, input.clientId),
        ),
      );
    const run = runRows[0];
    if (!run) {
      throw new AppError('NOT_FOUND', 'Không tìm thấy lượt gợi ý AI của khách hàng này');
    }
    if (input.intakeVersionId && run.intakeVersionId !== input.intakeVersionId) {
      throw new AppError('CONFLICT', 'Lượt gợi ý AI không thuộc phiên bản đánh giá đã chọn');
    }
    if (input.requireCurrent && run.status !== 'ready') {
      throw new AppError('CONFLICT', 'Lượt gợi ý AI chưa sẵn sàng để sử dụng');
    }

    const choiceRows = await this.db
      .select()
      .top(1)
      .from(recommendationChoices)
      .where(
        and(
          eq(recommendationChoices.runId, run.id),
          eq(recommendationChoices.counselorId, input.counselorId),
        ),
      );
    const choice = choiceRows[0];
    if (!choice) {
      throw new AppError('NOT_FOUND', 'Tham vấn viên không nằm trong lượt gợi ý AI đã chọn');
    }
    return { run, choice };
  }

  async listByClient(clientId: string, page = 1, limit = 10): Promise<ListByClientResult> {
    const safePage = Math.max(1, Math.floor(page));
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));

    const runRows = await this.db
      .select()
      .from(recommendationRuns)
      .where(eq(recommendationRuns.clientId, clientId))
      .orderBy(desc(recommendationRuns.createdAt), desc(recommendationRuns.id))
      .offset((safePage - 1) * safeLimit)
      .fetch(safeLimit);

    const [totals] = await this.db
      .select({ total: count() })
      .from(recommendationRuns)
      .where(eq(recommendationRuns.clientId, clientId));
    const total = Number(totals?.total ?? 0);

    const runs: RecommendationRunView[] = [];
    for (const run of runRows) {
      const choiceRows = await this.db
        .select()
        .from(recommendationChoices)
        .where(eq(recommendationChoices.runId, run.id))
        .orderBy(recommendationChoices.rank);
      runs.push({
        ...run,
        choices: choiceRows.map((choice) => ({
          ...choice,
          profileSnapshot: parseSnapshot(choice.profileSnapshot),
        })),
      });
    }

    return { runs, total, page: safePage, limit: safeLimit };
  }
}
