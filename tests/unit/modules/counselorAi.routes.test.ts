import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCounselorsRouter } from '../../../src/modules/counselors/presentation/counselors.routes.js';
import type { Db } from '../../../src/database/db.js';

const mocks = vi.hoisted(() => ({
  cacheRead: vi.fn(),
  cacheWrite: vi.fn(),
  intake: vi.fn(),
  profiles: vi.fn(),
  declined: vi.fn(),
  ai: vi.fn(),
  role: 'client',
}));
vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: 'client-own',
      role: mocks.role as 'client',
      email: 'client@example.test',
      fullName: 'Test client',
    };
    next();
  },
  optionalAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  roleGuard:
    (...roles: string[]) =>
    (req: Request, res: Response, next: NextFunction) =>
      roles.includes(req.user!.role) ? next() : res.sendStatus(403),
}));
vi.mock('../../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../../../src/core/cache/index.js', () => ({
  cachedRead: async (_key: string, loader: () => Promise<unknown>) => ({ data: await loader() }),
  cacheGet: mocks.cacheRead,
  queryHash: () => 'test-hash',
  cacheSet: mocks.cacheWrite,
  cacheInvalidate: vi.fn(),
}));
vi.mock('../../../src/modules/intake/application/IntakeService.js', () => ({
  IntakeService: class {
    findByClientId = mocks.intake;
    findLatestForMatching = mocks.intake;
  },
}));
vi.mock('../../../src/modules/counselors/application/CounselorsService.js', () => ({
  CounselorsService: class {
    listProfiles = mocks.profiles;
    listDeclinedCounselorIds = mocks.declined;
  },
}));
vi.mock('../../../src/modules/ai/application/aiService.js', () => ({ selectCounselors: mocks.ai }));

const FORMULATION = {
  presentingProblems: ['Lo âu kéo dài'],
  predisposingFactors: [],
  precipitatingFactors: [],
  perpetuatingFactors: [],
  protectiveFactors: ['Có gia đình hỗ trợ'],
  cbtHypothesis: 'Suy nghĩ thảm họa hóa duy trì lo âu.',
  riskAssessment: { level: 'low', rationale: 'Không ghi nhận ý tưởng tự hại.', immediateDanger: false },
  suggestedSpecialties: ['Lo âu'],
  suggestedPopulations: ['adults'],
  severity: 'moderate',
  missingInformation: [],
};

const app = express();
app.use('/counselors', createCounselorsRouter({} as Db));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.cacheRead.mockResolvedValue({ hit: false, value: null });
  mocks.cacheWrite.mockResolvedValue(undefined);
  mocks.role = 'client';
  mocks.intake.mockResolvedValue({
    completedAt: '2026-11-26',
    formulation: FORMULATION,
    intakeText: 'Lo âu',
    ageGroup: 'adult',
  });
  mocks.profiles.mockResolvedValue(
    ['t-1', 't-2', 't-3'].map((id) => ({
      id,
      userId: id,
      specialty: ['Lo âu'],
      populationSuitability: ['adults'],
      maxSeverity: 'severe',
      crisisCompetent: true,
    })),
  );
  mocks.declined.mockResolvedValue(['t-3']);
  mocks.ai.mockResolvedValue({
    suggestedSpecialties: ['Lo âu'],
    recommendations: [{ counselorId: 't-2', explanation: 'Chuyên môn lo âu phù hợp.' }],
  });
});
describe('GET counselors/match/ai integration through router', () => {
  it('uses stored intake and own client ID, removes declined profiles before AI', async () => {
    const response = await request(app).get('/counselors/match/ai?clientId=other');
    expect(response.status).toBe(200);
    expect(mocks.intake).toHaveBeenCalledWith('client-own');
    expect(mocks.ai.mock.calls[0]?.[0].intake.formulation).toEqual(FORMULATION);
    expect(mocks.ai.mock.calls[0]?.[0].counselors.map((c: { id: string }) => c.id)).toEqual([
      't-1',
      't-2',
    ]);
    expect(response.body.counselors[0]).toMatchObject({
      id: 't-2',
      aiExplanation: 'Chuyên môn lo âu phù hợp.',
    });
    expect(response.body.otherCounselors.map((c: { id: string }) => c.id)).toEqual(['t-1']);
  });
  it.each(['therapist', 'supervisor', 'admin'])(
    'rejects %s from client recommendation endpoint',
    async (role) => {
      mocks.role = role;
      expect((await request(app).get('/counselors/match/ai')).status).toBe(403);
      expect(mocks.ai).not.toHaveBeenCalled();
    },
  );
  it('returns explicit AI failure instead of ordinary matches', async () => {
    mocks.ai.mockResolvedValue(null);
    const response = await request(app).get('/counselors/match/ai');
    expect(response.body.status).toBe('ai_unavailable');
    expect(response.body.counselors).toEqual([]);
  });
  it('reuses Redis AI selection and merges current profile fields', async () => {
    mocks.cacheRead.mockResolvedValueOnce({
      hit: true,
      value: {
        status: 'ready',
        recommendations: [{ counselorId: 't-2', explanation: 'Vẫn phù hợp.' }],
        specialtyNeeded: ['Lo âu'],
      },
    });
    mocks.profiles.mockResolvedValue([
      {
        id: 't-1',
        specialty: ['Lo âu'],
        populationSuitability: ['adults'],
        maxSeverity: 'severe',
        crisisCompetent: true,
      },
      {
        id: 't-2',
        specialty: ['Lo âu'],
        populationSuitability: ['adults'],
        maxSeverity: 'severe',
        crisisCompetent: true,
        pricePerSession: 450000,
      },
      {
        id: 't-3',
        specialty: ['Lo âu'],
        populationSuitability: ['adults'],
        maxSeverity: 'severe',
        crisisCompetent: true,
      },
    ]);
    mocks.declined.mockResolvedValue([]);

    const response = await request(app).get('/counselors/match/ai');

    expect(mocks.ai).not.toHaveBeenCalled();
    expect(response.body.counselors[0]).toMatchObject({
      id: 't-2',
      pricePerSession: 450000,
      aiExplanation: 'Vẫn phù hợp.',
    });
    expect(response.body.otherCounselors.map((c: { id: string }) => c.id)).toEqual(['t-1', 't-3']);
  });

  it('asks AI again with the latest stored assessment', async () => {
    await request(app).get('/counselors/match/ai');
    mocks.intake.mockResolvedValue({
      completedAt: '2026-11-26',
      formulation: { ...FORMULATION, severity: 'mild' },
      intakeText: 'Đã ổn hơn',
      ageGroup: 'adult',
    });
    mocks.ai.mockResolvedValue({
      suggestedSpecialties: ['Tự chăm sóc'],
      recommendations: [{ counselorId: 't-1', explanation: 'Phù hợp với đánh giá mới.' }],
    });
    const response = await request(app).get('/counselors/match/ai');
    expect(mocks.ai.mock.calls[1]?.[0].intake.formulation.severity).toBe('mild');
    expect(response.body.counselors[0].id).toBe('t-1');
  });

  it('requires completed intake', async () => {
    mocks.intake.mockResolvedValue(null);
    expect((await request(app).get('/counselors/match/ai')).body.status).toBe('intake_required');
    expect(mocks.ai).not.toHaveBeenCalled();
  });
});
