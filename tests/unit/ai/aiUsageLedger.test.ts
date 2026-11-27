import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('../../../src/database/db.js', () => ({ getDbSync: () => ({ execute: mocks.execute }) }));
import {
  readAiUsageSummary,
  writeAiUsage,
} from '../../../src/modules/ai/application/aiUsageLedger.js';
describe('durable AI usage ledger', () => {
  it('reads monthly charged totals from durable SQL across API instances', async () => {
    mocks.execute.mockResolvedValueOnce({
      recordset: [{ costMonthVnd: 125, callCount: 3, estimatedCalls: 1 }],
    });
    await expect(readAiUsageSummary()).resolves.toEqual({
      costMonthVnd: 125,
      callCount: 3,
      estimatedCalls: 1,
    });
    mocks.execute.mockClear();
  });
  it('persists reservation, feature, model, estimated and actual costs without prompts', async () => {
    await writeAiUsage({
      reservationId: 'r1',
      feature: 'assistant_progress',
      userId: 'u1',
      model: 'model',
      reservedVnd: 100,
      chargedVnd: 50,
      estimated: false,
      status: 'completed',
    });
    expect(mocks.execute).toHaveBeenCalledOnce();
    const statement = mocks.execute.mock.calls[0]?.[0];
    expect(statement).toBeDefined();
    expect(JSON.stringify(statement)).not.toContain('sharedText');
  });
  it('propagates SQL failure so a charge is not silently lost', async () => {
    mocks.execute.mockRejectedValueOnce(new Error('SQL unavailable'));
    await expect(
      writeAiUsage({
        reservationId: 'r2',
        feature: 'soap_note',
        reservedVnd: 100,
        chargedVnd: 100,
        estimated: true,
        status: 'failed',
      }),
    ).rejects.toThrow('SQL unavailable');
  });
});
