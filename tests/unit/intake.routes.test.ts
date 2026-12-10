/**
 * Route `POST /intake` — hợp đồng 5P.
 *
 * Server là nguồn chân lý: formulation do AI sinh, không có đường nào để
 * client gửi sẵn kết luận lâm sàng hay điểm số. Formulation fail → 503
 * rõ ràng, KHÔNG lưu dữ liệu và KHÔNG fallback về 0.
 *
 * Payload chỉ nhận `intakeText`, `safetyAnswer`, `consent` (và mục tiêu/hoàn
 * cảnh của wizard). `ageGroup` KHÔNG đến từ body: server đọc hồ sơ client,
 * thiếu dữ kiện thì để trống thay vì suy đoán.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createIntakeRouter } from '../../src/modules/intake/presentation/intake.routes.js';
import type { Db } from '../../src/database/db.js';

const mocks = vi.hoisted(() => ({
  submit: vi.fn(),
  findByClientId: vi.fn(),
  findForReview: vi.fn(),
  formulateCase: vi.fn(),
  cacheInvalidate: vi.fn(),
  /** Hồ sơ client đọc từ DB (null = không có hồ sơ). */
  profileAge: null as number | null,
  hasProfile: true,
  /** `assigned_counselor_id` của client — dùng để kiểm tra phạm vi phụ trách. */
  assignedCounselorId: 'therapist-own',
  role: 'client',
}));

vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: mocks.role === 'therapist' ? 'therapist-own' : 'client-own',
      role: mocks.role as 'client',
      email: 'client@example.test',
      fullName: 'Test client',
    };
    next();
  },
  roleGuard:
    (...roles: string[]) =>
    (req: Request, res: Response, next: NextFunction) =>
      roles.includes(req.user!.role) ? next() : res.sendStatus(403),
}));

vi.mock('../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../../src/core/cache/index.js', () => ({
  cacheInvalidate: mocks.cacheInvalidate,
}));

vi.mock('../../src/modules/intake/application/IntakeService.js', () => ({
  IntakeService: class {
    submit = mocks.submit;
    findByClientId = mocks.findByClientId;
    findForReview = mocks.findForReview;
  },
}));

vi.mock('../../src/modules/ai/application/formulateCase.js', () => ({
  formulateCase: mocks.formulateCase,
}));

/**
 * DB giả lập: route đọc `client_profiles` để lấy tuổi (ageGroup) và
 * `assigned_counselor_id` (phạm vi therapist).
 */
const dbMock = vi.hoisted(() => ({
  select: vi.fn(),
  from: vi.fn(),
  where: vi.fn(),
  top: vi.fn(),
}));

vi.mock('../../src/database/db.js', () => ({}));

vi.mock('../../src/database/drizzle/schema.js', () => ({
  clientProfiles: {
    userId: 'user_id',
    age: 'age',
    assignedCounselorId: 'assigned_counselor_id',
    deletedAt: 'deleted_at',
  },
}));

const app = express();
app.use(express.json());
app.use('/intake', createIntakeRouter(dbMock as unknown as Db));

const FORMULATION = {
  presentingProblems: ['Mất ngủ gần đây'],
  predisposingFactors: [],
  precipitatingFactors: ['Áp lực công việc'],
  perpetuatingFactors: ['Né tránh công việc'],
  protectiveFactors: ['Gia đình'],
  cbtHypothesis: null,
  riskAssessment: { level: 'low', rationale: 'Không thấy dấu hiệu tự hại.', immediateDanger: false },
  suggestedSpecialties: ['Lo âu'],
  suggestedPopulations: ['adults'],
  severity: 'mild' as const,
  missingInformation: [],
};

const VALID_BODY = {
  consent: true,
  intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
  safetyAnswer: 'no',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = 'client';
  mocks.assignedCounselorId = 'therapist-own';
  mocks.profileAge = null;
  mocks.hasProfile = true;
  mocks.formulateCase.mockResolvedValue(FORMULATION);
  mocks.submit.mockResolvedValue({ id: 'ci-1', clientId: 'client-own', formulation: FORMULATION });
  mocks.findByClientId.mockResolvedValue(null);
  mocks.findForReview.mockResolvedValue({ id: 'ci-1', clientId: 'other' });

  // Chuỗi query Drizzle: `select({...}).top(1).from(table).where(cond)`.
  // Đọc giá trị lúc QUERY để test đổi được giữa các case.
  dbMock.select.mockReturnValue({
    top: () => ({
      from: () => ({
        where: () =>
          Promise.resolve(
            mocks.hasProfile
              ? [{ age: mocks.profileAge, assignedCounselorId: mocks.assignedCounselorId }]
              : [],
          ),
      }),
    }),
  });
});

describe('POST /intake — hợp đồng 5P', () => {
  it('nhận intakeText + safetyAnswer + consent và gọi AI server-side', async () => {
    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.status).toBe(201);
    expect(mocks.formulateCase).toHaveBeenCalledWith(
      expect.objectContaining({
        intakeText: VALID_BODY.intakeText,
        safetyAnswer: 'no',
      }),
      { userId: 'client-own' },
    );
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });

  it('không nhận điểm số hay kết luận do client tự gửi', async () => {
    const response = await request(app)
      .post('/intake')
      .send({ ...VALID_BODY, phq9Score: 0, answers: { q1: 0 }, formulation: FORMULATION });

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('từ chối ageGroup trong body (không tin client tự khai nhóm tuổi)', async () => {
    const response = await request(app).post('/intake').send({ ...VALID_BODY, ageGroup: 'adult' });

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('thiếu consent thì bị từ chối', async () => {
    const { consent: _consent, ...body } = VALID_BODY;
    const response = await request(app).post('/intake').send(body);

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('narrative quá ngắn thì bị từ chối', async () => {
    const response = await request(app)
      .post('/intake')
      .send({ ...VALID_BODY, intakeText: 'm'.repeat(29) });

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('narrative dài quá giới hạn thì bị từ chối', async () => {
    const response = await request(app)
      .post('/intake')
      .send({ ...VALID_BODY, intakeText: 'm'.repeat(4001) });

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('safetyAnswer ngoài enum thì bị từ chối', async () => {
    const response = await request(app)
      .post('/intake')
      .send({ ...VALID_BODY, safetyAnswer: 'maybe' });

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('AI fail thì trả 503 và KHÔNG lưu gì', async () => {
    mocks.formulateCase.mockResolvedValue(null);

    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.status).toBe(503);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.cacheInvalidate).not.toHaveBeenCalled();
  });

  it('AI throw thì cũng KHÔNG lưu gì', async () => {
    mocks.formulateCase.mockRejectedValue(new Error('boom'));

    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.status).toBeGreaterThanOrEqual(500);
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('trả formulation trong response để FE hiển thị bản nháp 5P', async () => {
    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.body.intake.formulation).toEqual(FORMULATION);
  });

  it('từ chối mục tiêu/hoàn cảnh của luồng cũ (không còn trong payload)', async () => {
    const response = await request(app)
      .post('/intake')
      .send({
        ...VALID_BODY,
        broadGoal: 'ngủ ngon',
        operationalGoals: 'A\nB',
        lifestyle: 'Ngủ: kém',
        suitability: 'Động lực: 4/5',
      });

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('chỉ client mới được nộp intake', async () => {
    mocks.role = 'therapist';
    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.status).toBe(403);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });
});

describe('POST /intake — ageGroup lấy từ hồ sơ đáng tin, không suy đoán', () => {
  it('hồ sơ có tuổi 16 → adolescent', async () => {
    mocks.profileAge = 16;

    await request(app).post('/intake').send(VALID_BODY);

    expect(mocks.formulateCase).toHaveBeenCalledWith(
      expect.objectContaining({ ageGroup: 'adolescent' }),
      expect.anything(),
    );
  });

  it('hồ sơ có tuổi 30 → adult', async () => {
    mocks.profileAge = 30;

    await request(app).post('/intake').send(VALID_BODY);

    expect(mocks.formulateCase).toHaveBeenCalledWith(
      expect.objectContaining({ ageGroup: 'adult' }),
      expect.anything(),
    );
  });

  it('hồ sơ có tuổi 65 → older', async () => {
    mocks.profileAge = 65;

    await request(app).post('/intake').send(VALID_BODY);

    expect(mocks.formulateCase).toHaveBeenCalledWith(
      expect.objectContaining({ ageGroup: 'older' }),
      expect.anything(),
    );
  });

  it('hồ sơ không có tuổi → undefined (unknown), không suy đoán', async () => {
    mocks.profileAge = null;

    await request(app).post('/intake').send(VALID_BODY);

    expect(mocks.formulateCase).toHaveBeenCalledWith(
      expect.objectContaining({ ageGroup: undefined }),
      expect.anything(),
    );
  });

  it('không có hồ sơ → undefined (unknown)', async () => {
    mocks.hasProfile = false;

    await request(app).post('/intake').send(VALID_BODY);

    expect(mocks.formulateCase).toHaveBeenCalledWith(
      expect.objectContaining({ ageGroup: undefined }),
      expect.anything(),
    );
  });

  it('lưu ageGroup lấy từ hồ sơ đáng tin vào version intake', async () => {
    mocks.profileAge = 16;

    await request(app).post('/intake').send(VALID_BODY);

    expect(mocks.submit).toHaveBeenCalledWith(
      'client-own',
      expect.objectContaining({ ageGroup: 'adolescent' }),
    );
  });
});

describe('GET /intake/clients/:clientId — phạm vi phụ trách', () => {
  it('therapist đọc được intake của client mình phụ trách', async () => {
    mocks.role = 'therapist';
    mocks.assignedCounselorId = 'therapist-own';

    const response = await request(app).get('/intake/clients/client-other');

    expect(response.status).toBe(200);
    expect(mocks.findForReview).toHaveBeenCalledWith('client-other');
  });

  it('therapist KHÔNG đọc được intake ngoài phạm vi phụ trách', async () => {
    mocks.role = 'therapist';
    mocks.assignedCounselorId = 'therapist-khác';

    const response = await request(app).get('/intake/clients/client-other');

    expect(response.status).toBe(403);
    expect(mocks.findForReview).not.toHaveBeenCalled();
  });

  it('client không được đọc intake của client khác', async () => {
    mocks.role = 'client';

    const response = await request(app).get('/intake/clients/client-other');

    expect(response.status).toBe(403);
    expect(mocks.findForReview).not.toHaveBeenCalled();
  });

  it('supervisor và admin vẫn đọc được mọi intake', async () => {
    mocks.role = 'supervisor';
    mocks.assignedCounselorId = 'therapist-khác';

    const response = await request(app).get('/intake/clients/client-other');

    expect(response.status).toBe(200);
    expect(mocks.findForReview).toHaveBeenCalledWith('client-other');
  });
});
