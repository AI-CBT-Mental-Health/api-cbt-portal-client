import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../../../src/database/db.js';
import { RecommendationHistoryService } from '../../../src/modules/matching/application/RecommendationHistoryService.js';

function database() {
  const values = vi.fn().mockResolvedValue(undefined);
  const where = vi.fn().mockResolvedValue([{ versionId: 'iv-1' }]);
  const tx = {
    select: vi.fn(() => ({ top: () => ({ from: () => ({ where }) }) })),
    insert: vi.fn(() => ({ values })),
  };
  const db = { transaction: vi.fn(async (work) => work(tx)) };
  return { db: db as unknown as Db, tx, values, where };
}

describe('recommendation history persistence', () => {
  it('saves a run and immutable ranked profile snapshots atomically', async () => {
    const { db, values } = database();
    const result = await new RecommendationHistoryService(db).saveRun({
      clientId: 'c-1', intakeVersionId: 'iv-1', status: 'ready', specialtyNeeded: ['Lo âu'],
      counselors: [{ id: 't-1', specialty: ['Lo âu'], aiExplanation: 'Phù hợp chuyên môn.' }],
    });
    expect(result.intakeVersionId).toBe('iv-1');
    expect(result.recommendationRunId).toBeTruthy();
    expect(values).toHaveBeenCalledTimes(2);
    expect(values.mock.calls[0]?.[0]).toMatchObject({ specialtyNeeded: JSON.stringify(['Lo âu']) });
    expect(values.mock.calls[1]![0][0]).toMatchObject({ runId: result.recommendationRunId, counselorId: 't-1', rank: 1, explanation: 'Phù hợp chuyên môn.' });
    expect(JSON.parse(values.mock.calls[1][0][0].profileSnapshot).id).toBe('t-1');
  });
  it('rejects stale intake without writing a run', async () => {
    const { db, values, where } = database();
    where.mockResolvedValue([]);
    await expect(new RecommendationHistoryService(db).saveRun({ clientId: 'c-1', intakeVersionId: 'iv-1', status: 'no_match', specialtyNeeded: [], counselors: [] })).rejects.toThrow();
    expect(values).not.toHaveBeenCalled();
  });
  it('records empty matching without inserting choices', async () => {
    const { db, values } = database();
    await new RecommendationHistoryService(db).saveRun({ clientId: 'c-1', intakeVersionId: 'iv-1', status: 'no_match', specialtyNeeded: [], counselors: [] });
    expect(values).toHaveBeenCalledTimes(1);
  });
  it('rejects duplicate or excessive choices before persistence', async () => {
    const { db, values } = database();
    const counselor = { id: 't-1', specialty: [], aiExplanation: 'Lý do' };
    await expect(new RecommendationHistoryService(db).saveRun({ clientId: 'c-1', intakeVersionId: 'iv-1', status: 'ready', specialtyNeeded: [], counselors: [counselor, counselor] })).rejects.toThrow();
    expect(values).not.toHaveBeenCalled();
  });
});
