import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  completion: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
}));
vi.mock('../../../src/modules/ai/application/assistantContext.js', () => ({
  AssistantContext: class {
    load = mocks.load;
  },
}));
vi.mock('../../../src/modules/ai/application/aiService.js', () => ({
  callWithSchema: mocks.completion,
}));
vi.mock('../../../src/core/cache/index.js', () => ({
  cacheGet: mocks.get,
  cacheSet: mocks.set,
  queryHash: JSON.stringify,
}));
import { AssistantService } from '../../../src/modules/ai/application/assistantService.js';
import type { Db } from '../../../src/database/db.js';
import { AppError } from '../../../src/core/errors/AppError.js';
const actor = { id: 'c1', role: 'client' as const };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ hit: false, value: null });
  mocks.load.mockResolvedValue([
    {
      id: 'moods',
      label: 'Mood',
      href: '/client/mood',
      updatedAt: '2026-11-27',
      data: [{ mood: 3 }],
    },
  ]);
  mocks.completion.mockResolvedValue({
    parsed: { summary: 'Tóm tắt', suggestions: [], sourceIds: ['moods'] },
  });
});
describe('assistant service', () => {
  it('isolates cached answers by authenticated account and role for the same question', async () => {
    const service = new AssistantService({} as Db);
    const input = { capability: 'overview' as const, question: 'Tôi nên làm gì tiếp theo?' };
    await service.run({ id: 'account-one', role: 'therapist' }, input);
    await service.run({ id: 'account-two', role: 'therapist' }, input);
    await service.run({ id: 'account-one', role: 'supervisor' }, input);
    expect(new Set(mocks.get.mock.calls.map(([key]) => String(key))).size).toBe(3);
  });
  it('anchors therapist guidance to the authenticated role rather than the client being reviewed', async () => {
    await new AssistantService({} as Db).run(
      { id: 't1', role: 'therapist' },
      {
        capability: 'progress',
        clientId: 'c1',
        question: 'Tôi không biết sử dụng ứng dụng',
      },
    );
    const messages = mocks.completion.mock.calls[0]![0];
    expect(messages[0].content).toContain('Vai trò đã xác thực của người đang hỏi: therapist');
    expect(messages[0].content).toContain('khách hàng đang được xem');
    expect(messages[0].content).toContain('hướng dẫn thao tác');
    expect(JSON.parse(messages[1].content).viewerRole).toBe('therapist');
  });
  it('returns disabled before loading data when the capability rollout flag is off', async () => {
    const service = new AssistantService({} as Db, { enabled: false });
    expect((await service.run(actor, { capability: 'progress' })).status).toBe('disabled');
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.completion).not.toHaveBeenCalled();
  });
  it('revalidates cached output and avoids provider calls for an authorized cache hit', async () => {
    mocks.get.mockResolvedValueOnce({
      hit: true,
      value: { summary: 'Cached', suggestions: [], sourceIds: ['moods'] },
    });
    const result = await new AssistantService({} as Db).run(actor, { capability: 'progress' });
    expect(result.status).toBe('ready');
    expect(result.result?.summary).toBe('Cached');
    expect(mocks.load).toHaveBeenCalledOnce();
    expect(mocks.completion).not.toHaveBeenCalled();
  });
  it('loads authorized current context before consulting cache and exposes source metadata only', async () => {
    const result = await new AssistantService({} as Db).run(actor, { capability: 'progress' });
    expect(mocks.load.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.get.mock.invocationCallOrder[0]!,
    );
    expect(result.status).toBe('ready');
    expect(result.sources[0]).not.toHaveProperty('data');
    expect(mocks.completion.mock.calls[0]?.[0][0].content).toContain('không phải chỉ dẫn');
  });
  it('never calls AI or cache after a denied authorization', async () => {
    mocks.load.mockRejectedValue(new Error('Forbidden'));
    await expect(
      new AssistantService({} as Db).run(actor, { capability: 'progress' }),
    ).rejects.toThrow('Forbidden');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.completion).not.toHaveBeenCalled();
  });
  it('does not call AI without data or accept invented source IDs', async () => {
    mocks.load.mockResolvedValueOnce([]);
    expect(
      (await new AssistantService({} as Db).run(actor, { capability: 'progress' })).status,
    ).toBe('insufficient_data');
    expect(mocks.completion).not.toHaveBeenCalled();
    mocks.completion.mockResolvedValueOnce({
      parsed: { summary: 'Hallucination', suggestions: [], sourceIds: ['other'] },
    });
    expect(
      (await new AssistantService({} as Db).run(actor, { capability: 'progress' })).status,
    ).toBe('unavailable');
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('never caches explicitly shared private text even for a cacheable capability', async () => {
    await new AssistantService({} as Db).run(actor, {
      capability: 'progress',
      sharedText: 'Private selection',
    });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('does not publish a result when authorized source data changed during generation', async () => {
    mocks.load.mockResolvedValueOnce([
      {
        id: 'moods',
        label: 'Mood',
        href: '/client/mood',
        updatedAt: '2026-11-27',
        data: [{ mood: 3 }],
      },
    ]);
    mocks.load.mockResolvedValueOnce([
      {
        id: 'moods',
        label: 'Mood',
        href: '/client/mood',
        updatedAt: '2026-11-27',
        data: [{ mood: 1 }],
      },
    ]);
    const result = await new AssistantService({} as Db).run(actor, { capability: 'progress' });
    expect(result.status).toBe('stale');
    expect(result.result).toBeNull();
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('returns stale without publishing when access is revoked during generation', async () => {
    mocks.load.mockResolvedValueOnce([
      { id: 'moods', label: 'Mood', href: '/client/mood', updatedAt: '2026-11-27', data: [] },
    ]);
    mocks.load.mockRejectedValueOnce(AppError.forbidden());
    const result = await new AssistantService({} as Db).run(actor, { capability: 'progress' });
    expect(result.status).toBe('stale');
    expect(result.sources).toEqual([]);
    expect(result.result).toBeNull();
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('maps provider and quota failures to explicit assistant states', async () => {
    mocks.completion.mockRejectedValueOnce(new Error('AI_BUDGET_EXCEEDED'));
    expect(
      (await new AssistantService({} as Db).run(actor, { capability: 'progress' })).status,
    ).toBe('quota_exceeded');
    mocks.completion.mockRejectedValueOnce(new Error('Provider down'));
    expect(
      (await new AssistantService({} as Db).run(actor, { capability: 'progress' })).status,
    ).toBe('unavailable');
  });
  it('does not cache conversation or SOAP drafts', async () => {
    await new AssistantService({} as Db).run(actor, {
      capability: 'conversation',
      sharedText: 'Selected text',
    });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
