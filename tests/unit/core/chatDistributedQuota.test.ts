import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ enabled: vi.fn(), increment: vi.fn() }));
vi.mock('../../../src/core/http/rateLimitConfig.js', () => ({ isRateLimitEnabled: mocks.enabled }));
vi.mock('../../../src/core/http/redisRateLimitStore.js', () => ({
  RedisRateLimitStore: class {
    increment = mocks.increment;
  },
}));
import { assertChatSendQuota } from '../../../src/modules/chat/infrastructure/chatRateLimit.js';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled.mockReturnValue(true);
});
describe('per-message distributed chat quota', () => {
  it('does not count when the administrator disabled chat limiting', async () => {
    mocks.enabled.mockReturnValue(false);
    await expect(assertChatSendQuota('u1')).resolves.toBeUndefined();
    expect(mocks.increment).not.toHaveBeenCalled();
  });
  it('counts every message with the authenticated user and rejects the 31st', async () => {
    mocks.increment
      .mockResolvedValueOnce({ totalHits: 30 })
      .mockResolvedValueOnce({ totalHits: 31 });
    await expect(assertChatSendQuota('u1')).resolves.toBeUndefined();
    await expect(assertChatSendQuota('u1')).rejects.toThrow('rate_limited');
    expect(mocks.increment).toHaveBeenNthCalledWith(1, 'u1');
    expect(mocks.increment).toHaveBeenNthCalledWith(2, 'u1');
  });
  it('propagates coordination outages instead of accepting unlimited sends', async () => {
    mocks.increment.mockRejectedValue(new Error('RATE_LIMIT_COORDINATION_UNAVAILABLE'));
    await expect(assertChatSendQuota('u1')).rejects.toThrow('RATE_LIMIT_COORDINATION_UNAVAILABLE');
  });
});
