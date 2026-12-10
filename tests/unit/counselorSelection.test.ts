import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectCounselors } from '../../src/modules/ai/application/aiService.js';
import * as llm from '../../src/modules/ai/domain/llmClient.js';
vi.mock('../../src/modules/ai/domain/llmClient.js', async () => ({
  ...(await vi.importActual<typeof llm>('../../src/modules/ai/domain/llmClient.js')),
  chatCompletion: vi.fn(),
}));
const input: Parameters<typeof selectCounselors>[0] = {
  intake: {
    completedAt: '2026-11-26',
    formulation: {
      presentingProblems: ['Lo âu'],
      predisposingFactors: [],
      precipitatingFactors: [],
      perpetuatingFactors: [],
      protectiveFactors: [],
      cbtHypothesis: null,
      riskAssessment: { level: 'low', rationale: 'Không có ý tưởng tự hại.', immediateDanger: false },
      suggestedSpecialties: ['Lo âu'],
      suggestedPopulations: ['adults'],
      severity: 'moderate',
      missingInformation: [],
    },
    intakeText: 'Lo âu',
    ageGroup: 'adult',
  },
  counselors: [
    { id: 't-1', specialty: ['Lo âu'], fullName: 'Private name', email: 'private@example.test' },
  ],
};
const completion = vi.mocked(llm.chatCompletion);
function respond(output: unknown) {
  completion.mockResolvedValueOnce({
    id: 'test',
    object: 'chat.completion',
    created: 1,
    model: 'test',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: { role: 'assistant', content: JSON.stringify(output) },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  });
}
afterEach(() => vi.clearAllMocks());
describe('AI selection output contract', () => {
  it('validates actual LLM JSON and sends only needed counselor facts', async () => {
    const output = {
      suggestedSpecialties: ['Lo âu'],
      recommendations: [{ counselorId: 't-1', explanation: 'Chuyên môn phù hợp với lo âu.' }],
    };
    respond(output);
    expect(await selectCounselors(input)).toEqual(output);
    const messages = completion.mock.calls[0]?.[0];
    expect(JSON.stringify(messages)).not.toContain('private@example.test');
    expect(JSON.stringify(messages)).not.toContain('Private name');
    const payload = JSON.parse(messages![1]!.content);
    expect(payload.intake).not.toHaveProperty('phq9Score');
    expect(payload.intake).not.toHaveProperty('gad7Score');
    expect(payload.intake).not.toHaveProperty('phq9Crisis');
    expect(payload.intake).not.toHaveProperty('intakeText');
    expect(payload.intake.formulation).toEqual(input.intake.formulation);
  });
  it.each([
    { suggestedSpecialties: [], recommendations: [{ counselorId: 't-1', explanation: ' ' }] },
    {
      suggestedSpecialties: [],
      recommendations: Array.from({ length: 4 }, () => ({
        counselorId: 't-1',
        explanation: 'Phù hợp',
      })),
    },
    { unexpected: true },
  ])('rejects invalid output %j', async (output) => {
    respond(output);
    expect(await selectCounselors(input)).toBeNull();
  });
  it('returns null for provider failure', async () => {
    completion.mockRejectedValueOnce(new Error('unavailable'));
    expect(await selectCounselors(input)).toBeNull();
  });
});
