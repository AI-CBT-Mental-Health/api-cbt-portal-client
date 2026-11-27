import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ eval: vi.fn(), ready: true }));
vi.mock('../../../src/core/cache/coordinationRedis.js', () => ({
  getCoordinationRedis: () =>
    Promise.resolve(mocks.ready ? { status: 'ready', eval: mocks.eval } : null),
}));
import { reserveAiBudget, settleAiBudget } from '../../../src/modules/ai/application/aiBudget.js';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.ready = true;
});
describe('distributed AI budget', () => {
  it('reserves atomically before work and rejects exhausted quota', async () => {
    mocks.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const reservation = await reserveAiBudget(20, 100);
    expect(reservation.amount).toBe(20);
    await expect(reserveAiBudget(20, 100)).rejects.toThrow('AI_BUDGET_EXCEEDED');
    expect(mocks.eval.mock.calls[0]?.[0]).toContain('INCRBY');
  });
  it('fails closed when coordination Redis is unavailable', async () => {
    mocks.ready = false;
    await expect(reserveAiBudget(20, 100)).rejects.toThrow('AI_COORDINATION_UNAVAILABLE');
  });
  it('settles actual usage atomically against the original reservation', async () => {
    mocks.eval.mockResolvedValue(1);
    const reservation = await reserveAiBudget(20, 100);
    await settleAiBudget(reservation, 7);
    expect(mocks.eval.mock.calls[1]?.[0]).toContain('HINCRBY');
    expect(mocks.eval.mock.calls[1]).toContain(7);
  });
  it('rejects invalid monetary values', async () => {
    await expect(reserveAiBudget(-1, 100)).rejects.toThrow();
    await expect(reserveAiBudget(Number.NaN, 100)).rejects.toThrow();
    expect(mocks.eval).not.toHaveBeenCalled();
  });
});
