import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ call: vi.fn(), direct: vi.fn(), constraints: vi.fn() }));
vi.mock('../../../src/modules/connection-requests/application/tools/scheduleTools.js', () => ({
  SCHEDULING_TOOLS: [],
  TOOL_HANDLERS: { get_client_time_constraints: mocks.constraints },
}));
vi.mock('../../../src/modules/ai/application/aiService.js', () => ({ callWithSchema: mocks.call }));
vi.mock('../../../src/modules/ai/domain/llmClient.js', async () => ({
  ...(await vi.importActual('../../../src/modules/ai/domain/llmClient.js')),
  chatCompletion: mocks.direct,
}));
import { runSchedulingOrchestrator } from '../../../src/modules/connection-requests/application/toolOrchestrator.js';
import type { Db } from '../../../src/database/db.js';

describe('scheduling shared AI coordination', () => {
  it('binds client IDs to server context instead of model arguments', async () => {
    const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
    mocks.call.mockResolvedValueOnce({
      raw: {
        usage,
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'tool1',
                  type: 'function',
                  function: {
                    name: 'get_client_time_constraints',
                    arguments: '{"clientId":"other-client"}',
                  },
                },
              ],
            },
          },
        ],
      },
      parsed: null,
    });
    mocks.call.mockResolvedValueOnce({
      raw: { usage, choices: [{ message: { content: '{"rationale":"Done"}' } }] },
      parsed: null,
    });
    mocks.constraints.mockResolvedValue({ existingSessions: [] });
    await runSchedulingOrchestrator({} as Db, {
      counselorId: 't1',
      counselorName: 'Therapist',
      clientId: 'c1',
      clientName: 'Client',
    });
    expect(mocks.constraints).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ clientId: 'c1' }),
    );
  });
  it('uses the same budgeted call wrapper for each scheduling round', async () => {
    const raw = {
      id: 'schedule',
      object: 'chat.completion',
      created: 0,
      model: 'test',
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: '{"rationale":"Available"}' },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    };
    mocks.call.mockResolvedValue({ raw, parsed: null });
    mocks.direct.mockResolvedValue(raw);
    const result = await runSchedulingOrchestrator({} as Db, {
      counselorId: 't1',
      counselorName: 'Therapist',
      clientId: 'c1',
      clientName: 'Client',
    });
    expect(result.rationale).toBe('Available');
    expect(mocks.call).toHaveBeenCalledWith(
      expect.any(Array),
      { feature: 'accept_scheduling', userId: 't1' },
      expect.objectContaining({ cacheTtl: 0, jsonMode: false, tools: expect.any(Array) }),
    );
    expect(mocks.direct).not.toHaveBeenCalled();
  });
});
