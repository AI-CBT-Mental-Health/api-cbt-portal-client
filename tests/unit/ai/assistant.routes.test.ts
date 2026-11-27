import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ run: vi.fn(), role: 'client' }));
vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: 'c1', role: mocks.role as 'client', email: '', fullName: '' };
    next();
  },
}));
vi.mock('../../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../../../src/modules/ai/application/assistantService.js', () => ({
  AssistantService: class {
    run = mocks.run;
  },
}));
import { createAssistantRouter } from '../../../src/modules/ai/presentation/assistant.routes.js';
import type { Db } from '../../../src/database/db.js';
const app = express();
app.use(express.json());
app.use(createAssistantRouter({} as Db));
app.use(
  (
    err: { status?: number; message: string },
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    res.status(err.status ?? 500).json({ message: err.message });
  },
);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.run.mockResolvedValue({ status: 'ready', result: { summary: 'OK' } });
});
describe('assistant HTTP contract', () => {
  it('uses server actor and strips model-supplied role or profile', async () => {
    const response = await request(app)
      .post('/assist')
      .send({ capability: 'progress', actor: { role: 'admin' }, profile: { score: 0 } });
    expect(response.status).toBe(200);
    expect(mocks.run).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', role: 'client' }), {
      capability: 'progress',
    });
  });
  it.each([
    { capability: 'run_sql' },
    { capability: 'lesson', sessionNumber: -1 },
    { capability: 'progress', sharedText: 'x'.repeat(20001) },
    { capability: 'worksheet' },
    { capability: 'feedback' },
  ])('rejects invalid input %o', async (body) => {
    expect((await request(app).post('/assist').send(body)).status).toBe(422);
    expect(mocks.run).not.toHaveBeenCalled();
  });
});
