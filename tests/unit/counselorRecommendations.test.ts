import { describe, expect, it, vi } from 'vitest';
import { recommendCounselors } from '../../src/modules/matching/application/recommendCounselors.js';

const intake = {
  completedAt: '2026-11-26',
  phq9Score: 12,
  gad7Score: 8,
  phq9Crisis: false,
  intakeText: 'Tôi lo âu',
  ageGroup: 'adult',
};
const counselors = Array.from({ length: 5 }, (_, i) => ({
  id: `t-${i}`,
  specialty: ['Lo âu'],
  maxSeverity: 'severe',
  populationSuitability: ['adults'],
  crisisCompetent: true,
}));
const output = {
  suggestedSpecialties: ['Lo âu'],
  recommendations: [2, 0, 1].map((i) => ({
    counselorId: `t-${i}`,
    explanation: `Chuyên môn lo âu phù hợp với nhu cầu của bạn (${i}).`,
  })),
};

describe('AI counselor recommendations', () => {
  it('uses AI order and individual explanations, separates remaining profiles', async () => {
    const ai = vi.fn().mockResolvedValue(output);
    const result = await recommendCounselors(counselors, intake, ai);
    expect(result.status).toBe('ready');
    expect(result.counselors.map((c) => c.id)).toEqual(['t-2', 't-0', 't-1']);
    expect(result.counselors[0]?.aiExplanation).toBe(output.recommendations[0]?.explanation);
    expect(result.otherCounselors.map((c) => c.id)).toEqual(['t-3', 't-4']);
    expect(ai).toHaveBeenCalledOnce();
  });
  it('does not call AI before completed intake', async () => {
    const ai = vi.fn();
    expect((await recommendCounselors(counselors, null, ai)).status).toBe('intake_required');
    expect(ai).not.toHaveBeenCalled();
  });
  it('distinguishes AI failure from a valid no-match result', async () => {
    expect(
      (await recommendCounselors(counselors, intake, vi.fn().mockResolvedValue(null))).status,
    ).toBe('ai_unavailable');
    expect(
      (
        await recommendCounselors(
          counselors,
          intake,
          vi.fn().mockRejectedValue(new Error('timeout')),
        )
      ).status,
    ).toBe('ai_unavailable');
    expect(
      (
        await recommendCounselors(
          counselors,
          intake,
          vi.fn().mockResolvedValue({ ...output, recommendations: [] }),
        )
      ).status,
    ).toBe('no_match');
  });
  it('rejects invented IDs, duplicates and more than three picks as AI failure', async () => {
    for (const picks of [
      [{ counselorId: 'invented', explanation: 'Phù hợp' }],
      [output.recommendations[0], output.recommendations[0]],
      [...output.recommendations, { counselorId: 't-3', explanation: 'Phù hợp' }],
      [{ counselorId: 't-0', explanation: ' ' }],
    ]) {
      const result = await recommendCounselors(
        counselors,
        intake,
        vi.fn().mockResolvedValue({ ...output, recommendations: picks }),
      );
      expect(result.status).toBe('ai_unavailable');
      expect(result.counselors).toEqual([]);
    }
  });
  it('does not fill missing recommendations with unrelated specialists', async () => {
    const result = await recommendCounselors(
      counselors,
      intake,
      vi.fn().mockResolvedValue({ ...output, recommendations: output.recommendations.slice(0, 1) }),
    );
    expect(result.counselors).toHaveLength(1);
    expect(result.otherCounselors).toHaveLength(4);
  });
  it('does not send unsupported crisis or severity profiles to AI', async () => {
    const ai = vi.fn().mockResolvedValue({ ...output, recommendations: [] });
    const unsafe = [
      { ...counselors[0]!, crisisCompetent: false },
      { ...counselors[1]!, maxSeverity: 'mild' },
    ];
    const result = await recommendCounselors(
      unsafe,
      { ...intake, phq9Crisis: true, phq9Score: 22 },
      ai,
    );
    expect(result.status).toBe('no_match');
    expect(ai).not.toHaveBeenCalled();
  });
  it('returns no match without calling AI when no counselors exist', async () => {
    const ai = vi.fn();
    expect((await recommendCounselors([], intake, ai)).status).toBe('no_match');
    expect(ai).not.toHaveBeenCalled();
  });
});
