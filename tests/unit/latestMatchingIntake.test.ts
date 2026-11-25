import { describe, expect, it, vi } from 'vitest';
import { IntakeService } from '../../src/modules/intake/application/IntakeService.js';
import type { Db } from '../../src/database/db.js';

function serviceWithLatest(rows: unknown[]) {
  const orderBy = vi.fn().mockResolvedValue(rows);
  const db = {
    select: () => ({ top: () => ({ from: () => ({ where: () => ({ orderBy }) }) }) }),
  } as unknown as Db;
  const service = new IntakeService(db);
  const saved = {
    completedAt: '2026-11-25T00:00:00Z',
    phq9Score: 12,
    phq9Crisis: false,
    updatedAt: '2026-11-25T00:00:00Z',
    intakeText: 'Lo âu',
  };
  vi.spyOn(service, 'findByClientId').mockResolvedValue(saved as never);
  return { service, saved, orderBy };
}
describe('latest assessment for AI matching', () => {
  it('uses newer PHQ-9 with original intake story', async () => {
    const { service, orderBy } = serviceWithLatest([
      { id: 'new', score: 3, crisis: false, assessedAt: '2026-11-26T00:00:00Z' },
    ]);
    const result = await service.findLatestForMatching('client-1');
    expect(result).toMatchObject({ phq9Score: 3, intakeText: 'Lo âu', assessmentId: 'new' });
    expect(orderBy).toHaveBeenCalled();
  });
  it('retains intake when assessment is older', async () => {
    const { service } = serviceWithLatest([
      { id: 'old', score: 20, crisis: true, assessedAt: '2026-11-24T00:00:00Z' },
    ]);
    expect((await service.findLatestForMatching('client-1'))?.phq9Score).toBe(12);
  });
  it('retains intake without a separate PHQ-9', async () => {
    const { service } = serviceWithLatest([]);
    expect((await service.findLatestForMatching('client-1'))?.phq9Score).toBe(12);
  });
  it('still requires completed intake', async () => {
    const { service, orderBy } = serviceWithLatest([]);
    vi.spyOn(service, 'findByClientId').mockResolvedValue(null);
    expect(await service.findLatestForMatching('client-1')).toBeNull();
    expect(orderBy).not.toHaveBeenCalled();
  });
});
