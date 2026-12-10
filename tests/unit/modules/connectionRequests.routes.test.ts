/**
 * Route `connection-requests` và luồng duyệt của giám sát viên.
 *
 * Trọng tâm: yêu cầu kết nối nay phải gắn với một "lượt gợi ý" (recommendation
 * run) và phiên bản đánh giá (intake version) đã sinh ra lựa chọn đó. Các test
 * dưới đây khoá ba hành vi dễ hỏng:
 *
 * 1. `POST /` không nhận yêu cầu thiếu `recommendationRunId` / `intakeVersionId`.
 * 2. Trước khi từ chối yêu cầu gốc, đề xuất của giám sát viên phải được kiểm
 *    chứng là một lựa chọn có thật trong lịch sử (`requireCurrent: false`).
 * 3. Duyệt / client xác nhận đề xuất phải kiểm tra lại tư cách hiện tại của
 *    tham vấn viên với yêu cầu có nguồn gốc; yêu cầu legacy chỉ kiểm tra tài
 *    khoản.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../src/core/errors/AppError.js';
import { connectionRequests } from '../../../src/database/drizzle/schema.js';
import { createConnectionRequestsRouter } from '../../../src/modules/connection-requests/presentation/connectionRequests.routes.js';
import type { Db } from '../../../src/database/db.js';

const mocks = vi.hoisted(() => ({
  role: 'client',
  userId: 'client-1',
  findChoice: vi.fn(),
  listByClient: vi.fn(),
  audit: vi.fn(),
  getThread: vi.fn(),
  findVersionForReview: vi.fn(),
  findForReview: vi.fn(),
  findLatestForMatching: vi.fn(),
  findCounselor: vi.fn(),
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: mocks.userId,
      role: mocks.role as 'client',
      email: 'actor@example.test',
      fullName: 'Test actor',
    };
    next();
  },
  roleGuard:
    (...roles: string[]) =>
    (req: Request, res: Response, next: NextFunction) =>
      roles.includes(req.user!.role) ? next() : res.sendStatus(403),
}));

vi.mock('../../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
  generalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../../../src/core/cache/index.js', () => ({
  cacheInvalidate: vi.fn(async () => undefined),
}));

vi.mock('../../../src/modules/audit/application/AuditService.js', () => ({
  AuditService: class {
    record = mocks.audit;
  },
}));

vi.mock('../../../src/modules/chat/domain/chatService.js', () => ({
  ChatService: class {
    getOrCreateThread = mocks.getThread;
  },
}));

vi.mock('../../../src/modules/intake/application/IntakeService.js', () => ({
  IntakeService: class {
    findVersionForReview = mocks.findVersionForReview;
    findForReview = mocks.findForReview;
    findLatestForMatching = mocks.findLatestForMatching;
  },
}));

vi.mock('../../../src/modules/counselors/application/CounselorsService.js', () => ({
  CounselorsService: class {
    findByUserOrProfileId = mocks.findCounselor;
  },
}));

vi.mock('../../../src/modules/matching/application/RecommendationHistoryService.js', () => ({
  RecommendationHistoryService: class {
    constructor(_db: unknown) {}
    findChoice = mocks.findChoice;
    listByClient = mocks.listByClient;
  },
}));

vi.mock('../../../src/modules/connection-requests/application/toolOrchestrator.js', () => ({
  runSchedulingOrchestrator: vi.fn(async () => undefined),
  OrchestratorTimeoutError: class OrchestratorTimeoutError extends Error {},
}));

vi.mock('../../../src/modules/connection-requests/application/slotPicker.js', () => ({
  pickAndCreateProposedSession: vi.fn(async () => null),
}));

let selectResults: unknown[][];
const updateCalls: { values: Record<string, unknown> }[] = [];
const insertCalls: { table: unknown; values: Record<string, unknown> }[] = [];

const db = {
  select: vi.fn(() => {
    // Query builder giả: mọi bước nối chuỗi trả lại chính nó, và nó là
    // "thenable" để cả `await .where(...)` lẫn `.where(...).orderBy(...)`
    // đều lấy được kết quả kế tiếp trong hàng đợi.
    const chain: Record<string, unknown> = {
      top: () => chain,
      from: () => chain,
      innerJoin: () => chain,
      where: () => chain,
      orderBy: () => chain,
      offset: () => chain,
      groupBy: () => chain,
      fetch: () => Promise.resolve(selectResults.shift() ?? []),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(selectResults.shift() ?? []).then(resolve, reject),
    };
    return chain;
  }),
  update: vi.fn(() => ({
    set: (values: Record<string, unknown>) => ({
      where: () => {
        updateCalls.push({ values });
        return {
          rowsAffected: [1],
          execute: () => Promise.resolve({ rowsAffected: [1] }),
          then: (resolve: (v: unknown) => unknown) =>
            Promise.resolve({ rowsAffected: [1] }).then(resolve),
        };
      },
    }),
  })),
  insert: vi.fn((table: unknown) => ({
    values: (values: Record<string, unknown>) => {
      insertCalls.push({ table, values });
      return Promise.resolve();
    },
  })),
  transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(db)),
} as unknown as Db;

const app = express();
app.use(express.json());
app.use('/connection-requests', createConnectionRequestsRouter(db));
app.use((err: AppError, _req: Request, res: Response, _next: NextFunction) => {
  res.status(err.status ?? 500).json({ code: err.code ?? 'INTERNAL_ERROR', message: err.message });
});

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cr-1',
    clientId: 'client-1',
    counselorId: 't-1',
    status: 'pending',
    origin: 'client',
    message: null,
    proposedAt: null,
    respondedAt: null,
    declineReason: null,
    reviewNote: null,
    reviewedAt: null,
    reviewedBy: null,
    sessionId: null,
    terminateReason: null,
    terminatedBy: null,
    recommendationRunId: null,
    intakeVersionId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

const activeTherapist = { id: 't-1', role: 'therapist', status: 'active' };

beforeEach(() => {
  vi.clearAllMocks();
  selectResults = [];
  updateCalls.length = 0;
  insertCalls.length = 0;
  mocks.role = 'client';
  mocks.userId = 'client-1';
  mocks.findChoice.mockResolvedValue({
    run: { id: 'run-1', clientId: 'client-1', intakeVersionId: 'iv-1', status: 'ready' },
    choice: { runId: 'run-1', counselorId: 't-1' },
  });
  mocks.listByClient.mockResolvedValue({ runs: [], total: 0, page: 1, limit: 10 });
  mocks.audit.mockResolvedValue(undefined);
  mocks.getThread.mockResolvedValue({ id: 'ct-1' });
  mocks.findVersionForReview.mockResolvedValue({
    id: 'ci-old',
    clientId: 'client-1',
    versionId: 'iv-1',
    intakeText: 'câu chuyện cũ',
    ageGroup: 'adult',
    safetyAnswer: 'no',
    consentRecordedAt: null,
    formulation: null,
    completedAt: '2026-11-01',
    createdAt: '2026-11-01',
    updatedAt: '2026-11-01',
  });
  mocks.findForReview.mockResolvedValue({
    id: 'ci-new',
    clientId: 'client-1',
    versionId: 'iv-2',
    intakeText: 'câu chuyện mới',
    ageGroup: 'adult',
    safetyAnswer: 'no',
    consentRecordedAt: null,
    formulation: null,
    completedAt: '2026-12-01',
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
  });
  mocks.findLatestForMatching.mockResolvedValue({
    id: 'ci-cur',
    clientId: 'client-1',
    versionId: 'iv-1',
    ageGroup: 'adult',
    formulation: {
      presentingProblems: ['Mất ngủ'],
      predisposingFactors: [],
      precipitatingFactors: [],
      perpetuatingFactors: [],
      protectiveFactors: [],
      cbtHypothesis: null,
      riskAssessment: { level: 'low', rationale: 'Không có dấu hiệu.', immediateDanger: false },
      suggestedSpecialties: [],
      suggestedPopulations: [],
      severity: 'mild',
      missingInformation: [],
    },
  });
  mocks.findCounselor.mockResolvedValue({
    id: 't-1',
    userId: 't-1',
    maxSeverity: 'severe',
    crisisCompetent: true,
    populationSuitability: ['adults'],
  });
});

describe('GET /connection-requests/review', () => {
  it('gắn đúng phiên bản đánh giá của yêu cầu và báo có bản mới hơn', async () => {
    mocks.role = 'supervisor';
    selectResults = [
      [
        {
          request: row({ intakeVersionId: 'iv-1' }),
          clientName: 'Lê Minh',
          clientEmail: 'lm@test.local',
          sortKey: '2026-12-01',
        },
      ],
      [{ id: 't-1', fullName: 'Phạm Sơn' }],
    ];

    const response = await request(app).get('/connection-requests/review');

    expect(response.status).toBe(200);
    expect(mocks.findVersionForReview).toHaveBeenCalledWith('client-1', 'iv-1');
    expect(response.body.requests[0]).toMatchObject({
      intakeVersionId: 'iv-1',
      legacySource: false,
      hasNewerIntake: true,
      intake: { intakeText: 'câu chuyện cũ' },
    });
  });

  it('yêu cầu legacy không có version: đánh dấu legacy và bỏ trống intake', async () => {
    mocks.role = 'supervisor';
    selectResults = [
      [
        {
          request: row(),
          clientName: 'Lê Minh',
          clientEmail: 'lm@test.local',
          sortKey: '2026-12-01',
        },
      ],
      [{ id: 't-1', fullName: 'Phạm Sơn' }],
    ];

    const response = await request(app).get('/connection-requests/review');

    expect(response.status).toBe(200);
    expect(mocks.findVersionForReview).not.toHaveBeenCalled();
    expect(response.body.requests[0]).toMatchObject({
      intakeVersionId: null,
      legacySource: true,
      intake: null,
    });
  });
});

describe('POST /connection-requests', () => {
  it('bắt buộc recommendationRunId và intakeVersionId', async () => {
    const response = await request(app).post('/connection-requests').send({ counselorId: 't-1' });

    expect(response.status).toBe(422);
    expect(mocks.findChoice).not.toHaveBeenCalled();
  });

  it('kiểm chứng lượt gợi ý hiện tại và lưu run + intake version', async () => {
    selectResults = [
      [activeTherapist], // assertActiveTherapist
      [], // serialize
      [], // existing requests
      [{ n: 0 }], // pending count
      [{ assignedCounselorId: null }], // profile
      [{ nickname: 'An', uniqueCode: '@an' }], // display identity
      [row({ recommendationRunId: 'run-1', intakeVersionId: 'iv-1' })], // findRequest
    ];

    const response = await request(app)
      .post('/connection-requests')
      .send({ counselorId: 't-1', recommendationRunId: 'run-1', intakeVersionId: 'iv-1' });

    expect(response.status).toBe(201);
    expect(mocks.findChoice).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        recommendationRunId: 'run-1',
        counselorId: 't-1',
        intakeVersionId: 'iv-1',
        requireCurrent: true,
      }),
    );
    const created = insertCalls.find((call) => call.table === connectionRequests);
    expect(created?.values).toMatchObject({
      recommendationRunId: 'run-1',
      intakeVersionId: 'iv-1',
    });
  });
});

describe('GET /connection-requests/:id/recommendations', () => {
  it('chỉ giám sát viên / quản trị viên được xem', async () => {
    mocks.role = 'client';

    const response = await request(app).get('/connection-requests/cr-1/recommendations');

    expect(response.status).toBe(403);
    expect(mocks.listByClient).not.toHaveBeenCalled();
  });

  it('trả lịch sử gợi ý có phân trang cho giám sát viên', async () => {
    mocks.role = 'supervisor';
    selectResults = [[row({ recommendationRunId: 'run-1', intakeVersionId: 'iv-1' })]];
    mocks.listByClient.mockResolvedValue({
      runs: [
        {
          id: 'run-1',
          intakeVersionId: 'iv-1',
          choices: [{ counselorId: 't-1', rank: 1, profileSnapshot: null }],
        },
      ],
      total: 1,
      page: 2,
      limit: 5,
    });

    const response = await request(app).get(
      '/connection-requests/cr-1/recommendations?page=2&limit=5',
    );

    expect(response.status).toBe(200);
    expect(mocks.listByClient).toHaveBeenCalledWith('client-1', 2, 5);
    expect(response.body).toMatchObject({
      total: 1,
      page: 2,
      limit: 5,
      recommendationRunId: 'run-1',
      intakeVersionId: 'iv-1',
    });
    expect(response.body.runs[0]).toMatchObject({
      id: 'run-1',
      sourceIntakeVersionId: 'iv-1',
      isSourceIntakeVersion: true,
      choices: [expect.objectContaining({ counselorId: 't-1', eligibility: expect.objectContaining({ current: true }) })],
    });
  });
});

describe('POST /connection-requests/:id/supervisor-reject', () => {
  it('đề xuất tham vấn viên phải kèm recommendationRunId', async () => {
    mocks.role = 'supervisor';
    selectResults = [[row()]];

    const response = await request(app)
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({ reason: 'không phù hợp', suggestedCounselorId: 't-2' });

    expect(response.status).toBe(422);
    expect(mocks.findChoice).not.toHaveBeenCalled();
  });

  it('kiểm chứng lựa chọn lịch sử TRƯỚC khi từ chối yêu cầu gốc', async () => {
    mocks.role = 'supervisor';
    selectResults = [[row()]];
    mocks.findChoice.mockRejectedValue(new AppError('FORBIDDEN', 'lựa chọn không hợp lệ'));

    const response = await request(app)
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({ reason: 'không phù hợp', suggestedCounselorId: 't-2', recommendationRunId: 'run-9' });

    expect(response.status).toBe(403);
    expect(mocks.findChoice).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        recommendationRunId: 'run-9',
        counselorId: 't-2',
        requireCurrent: false,
      }),
    );
    // Yêu cầu gốc không bị đổi trạng thái, không tạo đề xuất.
    expect(updateCalls).toHaveLength(0);
    expect(insertCalls.filter((call) => call.table === connectionRequests)).toHaveLength(0);
  });

  it('lưu run + intake version nguồn lên yêu cầu chờ client xác nhận', async () => {
    mocks.role = 'supervisor';
    selectResults = [
      [row()],
      [{ id: 't-2', role: 'therapist', status: 'active' }], // assertActiveTherapist
      [{ nickname: 'Bình', uniqueCode: '@binh' }],
      [row({ status: 'declined' })],
    ];
    mocks.findChoice.mockResolvedValue({
      run: { id: 'run-9', clientId: 'client-1', intakeVersionId: 'iv-9', status: 'superseded' },
      choice: { runId: 'run-9', counselorId: 't-2' },
    });

    const response = await request(app)
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({ reason: 'không phù hợp', suggestedCounselorId: 't-2', recommendationRunId: 'run-9' });

    expect(response.status).toBe(200);
    const suggestion = insertCalls.find(
      (call) => call.table === connectionRequests && call.values.origin === 'supervisor',
    );
    expect(suggestion?.values).toMatchObject({
      status: 'awaiting_client',
      counselorId: 't-2',
      recommendationRunId: 'run-9',
      intakeVersionId: 'iv-9',
    });
    expect(updateCalls.some((call) => call.values.status === 'declined')).toBe(true);
  });

  it('không đề xuất ai thì không cần kiểm chứng lịch sử, chỉ từ chối yêu cầu gốc', async () => {
    mocks.role = 'supervisor';
    selectResults = [
      [row()],
      [{ nickname: 'Bình', uniqueCode: '@binh' }],
      [row({ status: 'declined' })],
    ];

    const response = await request(app)
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({ reason: 'không phù hợp' });

    expect(response.status).toBe(200);
    expect(mocks.findChoice).not.toHaveBeenCalled();
    expect(updateCalls.some((call) => call.values.status === 'declined')).toBe(true);
  });
});

describe('POST /connection-requests/:id/supervisor-approve', () => {
  it('kiểm tra lại tư cách hiện tại của tham vấn viên với yêu cầu có nguồn gốc', async () => {
    mocks.role = 'supervisor';
    selectResults = [[row({ recommendationRunId: 'run-1', intakeVersionId: 'iv-1' })]];
    mocks.findChoice.mockRejectedValue(
      new AppError('CONFLICT', 'tham vấn viên không còn phù hợp'),
    );

    const response = await request(app)
      .post('/connection-requests/cr-1/supervisor-approve')
      .send({});

    expect(response.status).toBe(409);
    expect(mocks.findChoice).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        recommendationRunId: 'run-1',
        counselorId: 't-1',
        intakeVersionId: 'iv-1',
        requireCurrent: false,
      }),
    );
    expect(updateCalls).toHaveLength(0);
  });

  it('yêu cầu legacy chỉ kiểm tra tài khoản tham vấn viên', async () => {
    mocks.role = 'supervisor';
    selectResults = [
      [row()],
      [activeTherapist], // assertActiveTherapist
      [], // peer pending
      [{ nickname: 'An', uniqueCode: '@an' }], // display identity
      [row({ status: 'approved' })], // findRequest cuối
    ];

    const response = await request(app)
      .post('/connection-requests/cr-1/supervisor-approve')
      .send({});

    expect(response.status).toBe(200);
    expect(mocks.findChoice).not.toHaveBeenCalled();
    expect(updateCalls.some((call) => call.values.status === 'approved')).toBe(true);
  });
});

describe('POST /connection-requests/:id/client-accept-suggestion', () => {
  it('kiểm tra lại tư cách tham vấn viên trước khi gán cho yêu cầu có nguồn gốc', async () => {
    mocks.role = 'client';
    mocks.userId = 'client-1';
    selectResults = [
      [
        row({
          status: 'awaiting_client',
          origin: 'supervisor',
          recommendationRunId: 'run-1',
          intakeVersionId: 'iv-1',
        }),
      ],
      [], // peer pending
      [{ nickname: 'An', uniqueCode: '@an' }], // display identity
      [
        row({
          status: 'accepted',
          origin: 'supervisor',
          recommendationRunId: 'run-1',
          intakeVersionId: 'iv-1',
        }),
      ],
    ];

    const response = await request(app)
      .post('/connection-requests/cr-1/client-accept-suggestion')
      .send({});

    expect(response.status).toBe(200);
    expect(mocks.findChoice).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        recommendationRunId: 'run-1',
        counselorId: 't-1',
        requireCurrent: false,
      }),
    );
  });

  it('từ chối gán khi tham vấn viên không còn tư cách', async () => {
    mocks.role = 'client';
    mocks.userId = 'client-1';
    selectResults = [
      [
        row({
          status: 'awaiting_client',
          origin: 'supervisor',
          recommendationRunId: 'run-1',
          intakeVersionId: 'iv-1',
        }),
      ],
    ];
    mocks.findChoice.mockRejectedValue(new AppError('CONFLICT', 'không còn phù hợp'));

    const response = await request(app)
      .post('/connection-requests/cr-1/client-accept-suggestion')
      .send({});

    expect(response.status).toBe(409);
    expect(updateCalls).toHaveLength(0);
  });
});
