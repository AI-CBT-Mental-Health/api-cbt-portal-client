/**
 * Hợp đồng route connection-requests gắn với nguồn gợi ý AI & intake version.
 *
 * Dùng db giả lập theo bảng: mỗi bảng trả một mảng row cố định, mọi điều kiện
 * `where` được bỏ qua (điều kiện được kiểm ở domain/unit test riêng). Mục
 * đích của file này là kiểm tra hình dạng phản hồi và thứ tự validation của
 * route, không phải SQL thật.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';

import type { Db } from '../../src/database/db.js';

const state = vi.hoisted(() => {
  const role: 'client' | 'supervisor' | 'therapist' = 'client';
  const tables: Record<string, Record<string, unknown>[]> = {};
  return {
    role,
    userId: 'client-1',
    tables,
    findChoice: vi.fn(),
    listByClient: vi.fn(),
    supportsIntake: vi.fn(),
    findByUserOrProfileId: vi.fn(),
    findLatestForMatching: vi.fn(),
    audit: vi.fn(),
    thread: vi.fn(),
  };
});

vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: state.userId, role: state.role } as NonNullable<Request['user']>;
    next();
  },
  roleGuard:
    (...roles: string[]) =>
    (req: Request, res: Response, next: NextFunction) =>
      roles.includes(req.user!.role) ? next() : res.sendStatus(403),
}));

vi.mock('../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
  generalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../../src/core/cache/index.js', () => ({ cacheInvalidate: vi.fn() }));

vi.mock('../../src/modules/audit/application/AuditService.js', () => ({
  AuditService: class {
    record = state.audit;
  },
}));

vi.mock('../../src/modules/chat/domain/chatService.js', () => ({
  ChatService: class {
    getOrCreateThread = state.thread;
  },
}));

vi.mock('../../src/modules/matching/application/RecommendationHistoryService.js', () => ({
  RecommendationHistoryService: class {
    findChoice = state.findChoice;
    listByClient = state.listByClient;
  },
}));

vi.mock('../../src/modules/connection-requests/domain/recommendationSource.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, supportsIntake: state.supportsIntake };
});

vi.mock('../../src/modules/counselors/application/CounselorsService.js', () => ({
  CounselorsService: class {
    findByUserOrProfileId = state.findByUserOrProfileId;
  },
}));

vi.mock('../../src/modules/intake/application/IntakeService.js', () => ({
  IntakeService: class {
    findLatestForMatching = state.findLatestForMatching;
    findForReview = vi.fn((clientId: string) => {
      const rows = state.tables.client_intakes ?? [];
      const row = rows.find((r) => r.clientId === clientId);
      if (!row) throw new Error('NOT_FOUND');
      return Promise.resolve({
        ...row,
        versionId: row.versionId,
        formulation: row.formulation ? JSON.parse(row.formulation as string) : null,
      });
    });
    findVersionForReview = vi.fn((clientId: string, versionId: string) => {
      const rows = state.tables.intake_versions ?? [];
      const row = rows.find((r) => r.id === versionId && r.clientId === clientId);
      if (!row) throw new Error('NOT_FOUND');
      return Promise.resolve({ ...row, versionId: row.id });
    });
  },
}));

const tableKey = (table: unknown) => {
  try {
    return getTableName(table as Parameters<typeof getTableName>[0]);
  } catch {
    return String(table);
  }
};

const dbMock = {
  select: (projection?: unknown) => {
    const project = (rows: Record<string, unknown>[]) => {
      if (
        projection &&
        typeof projection === 'object' &&
        'request' in (projection as Record<string, unknown>)
      ) {
        return rows.map((row) => ({
          request: row,
          clientName: 'Client Name',
          clientEmail: 'client@example.com',
          clientNickname: 'CN',
          clientUniqueCode: 'C1',
          sortKey: typeof row.createdAt === 'string' ? row.createdAt : '',
        }));
      }
      return rows;
    };
    return {
      top: () => ({
        from: (table: unknown) => {
          const rows = project(state.tables[tableKey(table)] ?? []);
          const chain = {
            where: () => Object.assign([...rows], { orderBy: () => rows }),
            innerJoin: () => chain,
            orderBy: () => rows,
          };
          return chain;
        },
      }),
      from: (table: unknown) => {
        const rows = project(state.tables[tableKey(table)] ?? []);
        const chain = {
          where: () => Object.assign([...rows], { orderBy: () => rows }),
          orderBy: () => rows,
          innerJoin: () => chain,
          groupBy: () => rows,
        };
        return chain;
      },
    };
  },
  update: () => ({ set: () => ({ where: () => ({ execute: () => Promise.resolve([]) }) }) }),
  insert: () => ({ values: () => Promise.resolve([]) }),
  transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(dbMock),
} as unknown as Db;

import { createConnectionRequestsRouter } from '../../src/modules/connection-requests/presentation/connectionRequests.routes.js';

const FORMULATION = {
  presentingProblems: ['Lo âu'],
  predisposingFactors: [],
  precipitatingFactors: [],
  perpetuatingFactors: [],
  protectiveFactors: [],
  cbtHypothesis: null,
  riskAssessment: { level: 'low', rationale: 'Ổn', immediateDanger: false },
  suggestedSpecialties: ['Lo âu'],
  suggestedPopulations: ['adults'],
  severity: 'moderate',
  missingInformation: [],
};

function app() {
  const server = express();
  server.use(express.json());
  server.use('/connection-requests', createConnectionRequestsRouter(dbMock));
  server.use(
    (err: { status?: number }, _req: Request, res: Response, _next: NextFunction) =>
      res.status(err.status ?? 500).json({ message: (err as Error).message }),
  );
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.role = 'client';
  state.userId = 'client-1';
  state.tables = {
    connection_requests: [
      {
        id: 'cr-1',
        clientId: 'client-1',
        counselorId: 'ther-1',
        status: 'pending',
        origin: 'client',
        recommendationRunId: 'run-1',
        intakeVersionId: 'iv-1',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    intake_versions: [
      {
        id: 'iv-1',
        clientId: 'client-1',
        intakeText: 'Câu chuyện cũ',
        safetyAnswer: 'no',
        consentRecordedAt: '2026-11-01T00:00:00.000Z',
        formulation: JSON.stringify(FORMULATION),
        createdAt: '2026-11-01T00:00:00.000Z',
        completedAt: '2026-11-01T00:00:00.000Z',
      },
      {
        id: 'iv-2',
        clientId: 'client-1',
        intakeText: 'Câu chuyện mới',
        safetyAnswer: 'yes',
        consentRecordedAt: '2026-12-05T00:00:00.000Z',
        formulation: JSON.stringify(FORMULATION),
        createdAt: '2026-12-05T00:00:00.000Z',
        completedAt: '2026-12-05T00:00:00.000Z',
      },
    ],
    users: [
      {
        id: 'ther-1',
        role: 'therapist',
        status: 'active',
        fullName: 'T',
        nickname: 'T',
        uniqueCode: 'T1',
      },
    ],
    client_intakes: [
      {
        id: 'ci-1',
        clientId: 'client-1',
        versionId: 'iv-2',
        intakeText: 'Câu chuyện mới',
        ageGroup: null,
        safetyAnswer: 'yes',
        consentRecordedAt: '2026-12-05T00:00:00.000Z',
        formulation: JSON.stringify(FORMULATION),
        completedAt: '2026-12-05T00:00:00.000Z',
        createdAt: '2026-12-05T00:00:00.000Z',
        updatedAt: '2026-12-05T00:00:00.000Z',
      },
    ],
    client_profiles: [{ userId: 'client-1', assignedCounselorId: null }],
  };
  state.findChoice.mockImplementation(
    ({ counselorId }: { counselorId: string }) => ({
      run: { id: 'run-1', clientId: 'client-1', intakeVersionId: 'iv-1', status: 'ready' },
      choice: { runId: 'run-1', counselorId },
    }),
  );
  state.listByClient.mockResolvedValue({
    runs: [
      {
        id: 'run-1',
        clientId: 'client-1',
        intakeVersionId: 'iv-1',
        status: 'ready',
        choices: [{ counselorId: 'ther-1', profileSnapshot: { specialty: ['Lo âu'] } }],
      },
    ],
    total: 1,
    page: 2,
    limit: 5,
  });
  state.supportsIntake.mockReturnValue(true);
  state.findByUserOrProfileId.mockResolvedValue({ id: 'ther-1', crisisCompetent: true, maxSeverity: 'severe' });
  state.findLatestForMatching.mockResolvedValue({ versionId: 'iv-1', formulation: FORMULATION });
  state.thread.mockResolvedValue({ id: 'thread-1' });
});

describe('POST /connection-requests', () => {
  it('bắt buộc recommendationRunId và intakeVersionId', async () => {
    const res = await request(app()).post('/connection-requests').send({ counselorId: 'ther-1' });
    expect(res.status).toBe(422);
    expect(state.findChoice).not.toHaveBeenCalled();
  });

  it('lưu source recommendationRunId/intakeVersionId khi hợp lệ', async () => {
    state.tables.connection_requests = [];
    const res = await request(app()).post('/connection-requests').send({
      counselorId: 'ther-1',
      recommendationRunId: 'run-1',
      intakeVersionId: 'iv-1',
    });
    expect(res.status).toBe(201);
    expect(state.findChoice).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        recommendationRunId: 'run-1',
        intakeVersionId: 'iv-1',
        counselorId: 'ther-1',
        requireCurrent: true,
      }),
    );
  });

  it('chặn khi gợi ý không còn phù hợp hiện tại', async () => {
    state.tables.connection_requests = [];
    state.supportsIntake.mockReturnValue(false);
    const res = await request(app()).post('/connection-requests').send({
      counselorId: 'ther-1',
      recommendationRunId: 'run-1',
      intakeVersionId: 'iv-1',
    });
    expect(res.status).toBe(409);
  });

  it('chặn khi lượt gợi ý thuộc phiên bản đánh giá cũ hơn bản hiện tại', async () => {
    state.tables.connection_requests = [];
    // Run được lưu cho iv-0, nhưng client đã nộp iv-1 (bản hiện tại).
    state.findChoice.mockResolvedValue({
      run: { id: 'run-old', clientId: 'client-1', intakeVersionId: 'iv-0', status: 'ready' },
      choice: { runId: 'run-old', counselorId: 'ther-1' },
    });
    const res = await request(app()).post('/connection-requests').send({
      counselorId: 'ther-1',
      recommendationRunId: 'run-old',
      intakeVersionId: 'iv-0',
    });
    expect(res.status).toBe(409);
    expect(state.audit).not.toHaveBeenCalled();
  });
});

describe('GET /connection-requests/review', () => {
  it('dùng intake theo request.intakeVersionId, không thay bằng intake mới', async () => {
    state.role = 'supervisor';
    state.userId = 'sup-1';
    const res = await request(app()).get('/connection-requests/review');
    expect(res.status).toBe(200);
    const item = res.body.requests[0];
    expect(item.intake.intakeVersionId).toBe('iv-1');
    expect(item.intake.intakeText).toBe('Câu chuyện cũ');
    expect(item.hasNewerIntake).toBe(true);
    expect(item.legacySource).toBe(false);
    expect(item.intake.completedAt).toBe('2026-11-01T00:00:00.000Z');
  });

  it('legacySource=true khi request không có intakeVersionId', async () => {
    state.role = 'supervisor';
    state.userId = 'sup-1';
    state.tables.connection_requests![0]!.intakeVersionId = null;
    const res = await request(app()).get('/connection-requests/review');
    expect(res.body.requests[0].legacySource).toBe(true);
  });
});

describe('GET /connection-requests/:id/recommendations', () => {
  it('chỉ supervisor/admin và phân trang page/limit lịch sử của client', async () => {
    state.role = 'supervisor';
    state.userId = 'sup-1';
    const res = await request(app()).get('/connection-requests/cr-1/recommendations?page=2&limit=5');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 1, page: 2, limit: 5 });
    expect(res.body.runs[0].id).toBe('run-1');
    expect(res.body.runs[0].choices[0].profileSnapshot).toEqual({ specialty: ['Lo âu'] });
    expect(res.body.runs[0].sourceIntakeVersionId).toBe('iv-1');
    expect(res.body.runs[0].isSourceIntakeVersion).toBe(true);
    expect(res.body.runs[0].choices[0].eligibility.current).toBe(true);
  });

  it('client không được xem lịch sử gợi ý của người khác', async () => {
    state.role = 'client';
    const res = await request(app()).get('/connection-requests/cr-1/recommendations');
    expect(res.status).toBe(403);
  });
});

describe('POST /connection-requests/:id/supervisor-reject', () => {
  it('bắt buộc recommendationRunId khi đề xuất counselor khác', async () => {
    state.role = 'supervisor';
    state.userId = 'sup-1';
    const res = await request(app())
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({ reason: 'Không phù hợp', suggestedCounselorId: 'ther-2' });
    expect(res.status).toBe(422);
    expect(state.findChoice).not.toHaveBeenCalled();
  });

  it('validate source trước khi ghi; lưu source lên suggestion', async () => {
    state.role = 'supervisor';
    state.userId = 'sup-1';
    const res = await request(app())
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({
        reason: 'Không phù hợp',
        suggestedCounselorId: 'ther-2',
        recommendationRunId: 'run-1',
      });
    expect(res.status).toBe(200);
    expect(state.findChoice).toHaveBeenCalled();
    expect(res.body.suggestion.recommendationRunId).toBe('run-1');
    expect(res.body.suggestion.intakeVersionId).toBe('iv-1');
  });

  it('không ghi khi gợi ý không còn phù hợp hiện tại', async () => {
    state.role = 'supervisor';
    state.userId = 'sup-1';
    state.supportsIntake.mockReturnValue(false);
    const res = await request(app())
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({
        reason: 'Không phù hợp',
        suggestedCounselorId: 'ther-2',
        recommendationRunId: 'run-1',
      });
    expect(res.status).toBe(409);
    expect(state.audit).not.toHaveBeenCalled();
  });

  it('chặn khi tham vấn viên đề xuất không còn vai trò/tài khoản hoạt động', async () => {
    state.role = 'supervisor';
    state.userId = 'sup-1';
    // `ther-2` không tồn tại trong bảng users đang hoạt động.
    state.tables.users = [];
    const res = await request(app())
      .post('/connection-requests/cr-1/supervisor-reject')
      .send({
        reason: 'Không phù hợp',
        suggestedCounselorId: 'ther-2',
        recommendationRunId: 'run-1',
      });
    expect(res.status).toBe(404);
    // Yêu cầu gốc nguyên vẹn: không audit, không tạo đề xuất.
    expect(state.audit).not.toHaveBeenCalled();
  });
});
