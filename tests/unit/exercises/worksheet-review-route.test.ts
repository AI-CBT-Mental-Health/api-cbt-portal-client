/**
 * HTTP contract cho `POST /exercises/:id/work/review/ai-draft`.
 *
 * Trọng tâm: bản nháp **không** bao giờ tự publish, gắn đúng version, và bị
 * chặn khi người gọi không phải tham vấn viên phụ trách.
 */
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'therapist' as 'therapist' | 'client',
  userId: 't1',
  draft: vi.fn(),
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: mocks.userId,
      role: mocks.role,
      email: '',
      fullName: '',
    };
    next();
  },
}));

vi.mock('../../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../../../src/modules/exercises/application/submissionAccess.js', () => ({
  exerciseAccess: vi.fn(async () => ({
    id: 'ex-1',
    clientId: 'c1',
    counselorId: 't1',
    title: 'Nhật ký suy nghĩ 7 cột',
    description: 'Hoàn thành 7 cột cho một tình huống.',
    status: 'submitted',
    deletedAt: null,
    worksheetSnapshot: null,
  })),
}));

vi.mock('../../../src/modules/exercises/application/worksheetReviewService.js', () => ({
  WorksheetReviewService: class {
    draft = mocks.draft;
  },
}));

import { submissionReviewRouter } from '../../../src/modules/exercises/presentation/submissionReview.routes.js';
import type { Db } from '../../../src/database/db.js';

const app = express();
app.use(express.json());
app.use('/exercises', submissionReviewRouter({} as Db));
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
  mocks.role = 'therapist';
  mocks.userId = 't1';
  mocks.draft.mockResolvedValue({
    status: 'ready',
    draft: {
      summary: 'Nhật ký suy nghĩ 7 cột: bài điền đủ các cột.',
      checklist: [{ label: 'Tình huống', status: 'completed', note: '' }],
      observations: ['Có bằng chứng ở cả hai phía.'],
      nextStepQuestions: ['Suy nghĩ này dựa trên điều gì?'],
      guidanceIds: ['homework-review'],
    },
    draftPendingConfirmation: true,
    published: false,
    version: 2,
    versionId: 'v2',
    guidance: [{ id: 'homework-review', title: 'Rà soát bài tập', reference: 'Module 10' }],
    unreadableAttachments: [],
  });
});

describe('worksheet AI draft HTTP contract', () => {
  it('returns the draft bound to the requested version without publishing it', async () => {
    const response = await request(app)
      .post('/exercises/ex-1/work/review/ai-draft')
      .send({ version: 2 });
    expect(response.status).toBe(200);
    expect(response.body.draft.version).toBe(2);
    expect(response.body.draft.published).toBe(false);
    expect(response.body.draft.draftPendingConfirmation).toBe(true);
    expect(mocks.draft).toHaveBeenCalledWith(
      expect.objectContaining({
        exerciseId: 'ex-1',
        version: 2,
        actor: expect.objectContaining({ id: 't1', role: 'therapist' }),
      }),
    );
  });

  it('rejects a request without a version', async () => {
    const response = await request(app).post('/exercises/ex-1/work/review/ai-draft').send({});
    expect(response.status).toBe(422);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('rejects a non-positive version', async () => {
    const response = await request(app)
      .post('/exercises/ex-1/work/review/ai-draft')
      .send({ version: 0 });
    expect(response.status).toBe(422);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('refuses to draft for a client', async () => {
    mocks.role = 'client';
    const response = await request(app)
      .post('/exercises/ex-1/work/review/ai-draft')
      .send({ version: 2 });
    expect(response.status).toBe(403);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('surfaces an explicit insufficient-content state instead of a fake draft', async () => {
    mocks.draft.mockResolvedValue({
      status: 'insufficient_content',
      draft: null,
      draftPendingConfirmation: true,
      published: false,
      version: 2,
      versionId: 'v2',
      guidance: [],
      unreadableAttachments: [],
    });
    const response = await request(app)
      .post('/exercises/ex-1/work/review/ai-draft')
      .send({ version: 2 });
    expect(response.status).toBe(200);
    expect(response.body.draft.status).toBe('insufficient_content');
    expect(response.body.draft.draft).toBeNull();
    expect(response.body.draft.published).toBe(false);
  });

  it('reports attachments whose text could not be extracted', async () => {
    mocks.draft.mockResolvedValue({
      status: 'ready',
      draft: {
        summary: 'Tóm tắt',
        checklist: [],
        observations: [],
        nextStepQuestions: [],
        guidanceIds: [],
      },
      draftPendingConfirmation: true,
      published: false,
      version: 2,
      versionId: 'v2',
      guidance: [],
      unreadableAttachments: [{ id: 'f1', name: 'baitap.pdf', mime: 'application/pdf' }],
    });
    const response = await request(app)
      .post('/exercises/ex-1/work/review/ai-draft')
      .send({ version: 2 });
    expect(response.status).toBe(200);
    expect(response.body.draft.unreadableAttachments).toEqual([
      { id: 'f1', name: 'baitap.pdf', mime: 'application/pdf' },
    ]);
  });
});
