/**
 * Kiểm tra phạm vi truy cập (RBAC/ABAC) của route matching counselor.
 *
 * - Client chỉ được xem dữ liệu của CHÍNH mình; `?clientId=` do client gửi bị bỏ qua.
 * - Therapist chỉ được xem client đã được gán cho mình (`assigned_counselor_id`).
 * - Supervisor/admin được xem client bất kỳ.
 * - Client không tồn tại hoặc nằm ngoài phạm vi → 404 (không lộ sự tồn tại).
 */
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCounselorsRouter } from '../../../src/modules/counselors/presentation/counselors.routes.js';
import type { Db } from '../../../src/database/db.js';

const mocks = vi.hoisted(() => ({
  cacheRead: vi.fn(),
  cacheWrite: vi.fn(),
  intake: vi.fn(),
  latestIntake: vi.fn(),
  profiles: vi.fn(),
  declined: vi.fn(),
  ai: vi.fn(),
  scope: vi.fn(),
  role: 'client',
  userId: 'client-own',
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: mocks.userId,
      role: mocks.role as 'client',
      email: 'user@example.test',
      fullName: 'Test user',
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
    findLatestForMatching = mocks.latestIntake;
  },
}));
vi.mock('../../../src/modules/counselors/application/CounselorsService.js', () => ({
  CounselorsService: class {
    listProfiles = mocks.profiles;
    listDeclinedCounselorIds = mocks.declined;
    assertTargetClientInScope = mocks.scope;
    listCurriculaWithSessions = vi.fn().mockResolvedValue([]);
  },
}));
vi.mock('../../../src/modules/ai/application/aiService.js', () => ({ selectCounselors: mocks.ai }));

const app = express();
app.use('/counselors', createCounselorsRouter({} as Db));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = 'client';
  mocks.userId = 'client-own';
  mocks.scope.mockResolvedValue(undefined);
  mocks.cacheRead.mockResolvedValue({ hit: false, value: null });
  mocks.cacheWrite.mockResolvedValue(undefined);
  mocks.intake.mockResolvedValue(null);
  mocks.latestIntake.mockResolvedValue(null);
  mocks.profiles.mockResolvedValue([]);
  mocks.declined.mockResolvedValue([]);
  mocks.ai.mockResolvedValue(null);
});

describe('GET /counselors/match/ranked — phạm vi target client', () => {
  it('client gửi clientId của người khác thì vẫn bị ép về chính mình', async () => {
    const response = await request(app).get('/counselors/match/ranked?clientId=someone-else');
    expect(response.status).toBe(200);
    expect(mocks.scope).toHaveBeenCalledWith(
      expect.objectContaining({
        targetClientId: 'client-own',
        viewerId: 'client-own',
        viewerRole: 'client',
      }),
    );
  });

  it('therapist xem client được giao', async () => {
    mocks.role = 'therapist';
    mocks.userId = 'therapist-1';
    const response = await request(app).get('/counselors/match/ranked?clientId=client-1');
    expect(response.status).toBe(200);
    expect(mocks.scope).toHaveBeenCalledWith(
      expect.objectContaining({ targetClientId: 'client-1', viewerId: 'therapist-1' }),
    );
  });

  it('therapist xem client ngoài phạm vi → 404', async () => {
    const { AppError } = await import('../../../src/core/errors/AppError.js');
    mocks.role = 'therapist';
    mocks.userId = 'therapist-1';
    mocks.scope.mockRejectedValue(AppError.notFound('client'));
    const response = await request(app).get('/counselors/match/ranked?clientId=not-mine');
    expect(response.status).toBe(404);
    expect(mocks.profiles).not.toHaveBeenCalled();
  });

  it('supervisor xem client bất kỳ', async () => {
    mocks.role = 'supervisor';
    mocks.userId = 'supervisor-1';
    const response = await request(app).get('/counselors/match/ranked?clientId=client-x');
    expect(response.status).toBe(200);
    expect(mocks.scope).toHaveBeenCalledWith(
      expect.objectContaining({ targetClientId: 'client-x', viewerRole: 'supervisor' }),
    );
  });

  it('không còn chấm điểm PHQ/GAD từ query string', async () => {
    const response = await request(app).get(
      '/counselors/match/ranked?phq9Score=27&gad7Score=21&crisis=true',
    );
    expect(response.status).toBeLessThan(500);
    expect(JSON.stringify(response.body)).not.toMatch(/matchScore|penaltyTotal/);
  });
});

describe('GET /counselors/match/ai', () => {
  it('client gửi clientId của người khác thì vẫn đọc intake của chính mình', async () => {
    await request(app).get('/counselors/match/ai?clientId=someone-else');
    expect(mocks.latestIntake).toHaveBeenCalledWith('client-own');
  });
});
