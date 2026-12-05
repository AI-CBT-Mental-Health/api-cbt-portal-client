import { beforeEach, describe, expect, it, vi } from 'vitest';
const { callWithSchema } = vi.hoisted(() => ({ callWithSchema: vi.fn() }));
vi.mock('../../src/modules/ai/application/aiService.js', () => ({ callWithSchema }));
vi.mock('../../src/core/logger/logger.js', () => ({ logger: { warn: vi.fn() } }));
import { formulateCase } from '../../src/modules/ai/application/formulateCase.js';

beforeEach(() => vi.clearAllMocks());
describe('5P AI orchestration', () => {
  it('validates with a bounded call, account-scoped metadata and no shared narrative cache', async () => {
    callWithSchema.mockResolvedValue({ parsed: null });
    expect(
      await formulateCase(
        { intakeText: 'Synthetic case', safetyAnswer: 'unsure' },
        { userId: 'client-test' },
      ),
    ).toBeNull();
    const [, meta, options] = callWithSchema.mock.calls[0]!;
    expect(meta).toEqual({ feature: 'case_formulation_5p', userId: 'client-test' });
    expect(options.cacheTtl).toBe(0);
    expect(options.timeoutMs).toBeLessThan(60_000);
    expect(options.schema.safeParse({}).success).toBe(false);
  });
  it('returns an explicit unavailable result when provider or budget fails', async () => {
    callWithSchema.mockRejectedValue(new Error('provider unavailable'));
    expect(
      await formulateCase(
        { intakeText: 'Synthetic case', safetyAnswer: 'no' },
        { userId: 'client-test' },
      ),
    ).toBeNull();
  });
});
