import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../../../src/database/db.js';
const mocks = vi.hoisted(() => ({ load: vi.fn(), call: vi.fn() }));
vi.mock('../../../src/modules/ai/application/assistantContext.js', () => ({
  AssistantContext: class {
    load = mocks.load;
  },
}));
vi.mock('../../../src/modules/ai/application/aiService.js', () => ({ callWithSchema: mocks.call }));
import { ScheduleDraftService } from '../../../src/modules/ai/application/scheduleDraftService.js';

describe('natural language schedule draft', () => {
  it('checks assigned-client access before generating and returns only a proposal', async () => {
    mocks.load.mockResolvedValue([]);
    mocks.call.mockResolvedValue({
      parsed: { title: 'Buổi giả lập', scheduledAt: '2026-12-20T09:00:00+07:00', durationMin: 50 },
    });
    const result = await new ScheduleDraftService({} as Db).generate(
      { id: 't1', role: 'therapist' },
      'c1',
      'Ngày 20/12/2026 lúc 9 giờ, 50 phút',
    );
    expect(result).toMatchObject({ clientId: 'c1', counselorId: 't1', durationMin: 50 });
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });
  it('rejects unauthorized clients before calling the provider', async () => {
    mocks.call.mockClear();
    mocks.load.mockRejectedValue(new Error('Forbidden'));
    await expect(
      new ScheduleDraftService({} as Db).generate(
        { id: 't1', role: 'therapist' },
        'c2',
        'Ngày mai',
      ),
    ).rejects.toThrow('Forbidden');
    expect(mocks.call).not.toHaveBeenCalled();
  });
  it('rejects malformed provider dates', async () => {
    mocks.load.mockResolvedValue([]);
    mocks.call.mockResolvedValue({
      parsed: { title: 'Buổi giả lập', scheduledAt: 'invalid', durationMin: 50 },
    });
    await expect(
      new ScheduleDraftService({} as Db).generate(
        { id: 't1', role: 'therapist' },
        'c1',
        'Ngày mai',
      ),
    ).rejects.toThrow();
  });
});
