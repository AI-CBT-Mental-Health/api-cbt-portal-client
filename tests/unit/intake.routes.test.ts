/**
 * Route `POST /intake` — hợp đồng 5P.
 *
 * Server là nguồn chân lý: formulation do AI sinh, không có đường nào để
 * client gửi sẵn kết luận lâm sàng hay điểm số. Formulation fail → 503
 * rõ ràng, KHÔNG lưu dữ liệu và KHÔNG fallback về 0.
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
 * DB giả lập cho route review: route tra `client_profiles.assigned_counselor_id`
 * để biết client có thuộc phạm vi phụ trách của therapist hay không.
 */
const dbMock = vi.hoisted(() => ({
  select: vi.fn(),
  from: vi.fn(),
  where: vi.fn(),
  top: vi.fn(),
}));

vi.mock('../../src/database/db.js', () => ({}));

vi.mock('../../src/database/drizzle/schema.js', () => ({
  clientProfiles: { userId: 'user_id', assignedCounselorId: 'assigned_counselor_id' },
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
  ageGroup: 'adult',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = 'client';
  mocks.assignedCounselorId = 'therapist-own';
  mocks.formulateCase.mockResolvedValue(FORMULATION);
  mocks.submit.mockResolvedValue({ id: 'ci-1', clientId: 'client-own', formulation: FORMULATION });
  mocks.findByClientId.mockResolvedValue(null);
  mocks.findForReview.mockResolvedValue({ id: 'ci-1', clientId: 'other' });

  // Chuỗi query cho route review — trả về hồ sơ client với bác sĩ phụ trách.
  // Khớp đúng thứ tự Drizzle: `select().top(1).from(table).where(cond)`.
  // Đọc `assignedCounselorId` lúc QUERY (không lúc setup) để test đổi được
  // giá trị giữa các case.
  dbMock.select.mockReturnValue({
    top: () => ({
      from: () => ({
        where: () =>
          Promise.resolve([{ assignedCounselorId: mocks.assignedCounselorId }]),
      }),
    }),
  });
});

describe('POST /intake — hợp đồng 5P', () => {
  it('nhận narrative + consent + safetyAnswer + ageGroup và gọi AI server-side', async () => {
    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.status).toBe(201);
    expect(mocks.formulateCase).toHaveBeenCalledWith(
      {
        intakeText: VALID_BODY.intakeText,
        broadGoal: null,
        operationalGoals: null,
        lifestyle: null,
        suitability: null,
        ageGroup: 'adult',
        safetyAnswer: 'no',
      },
      { userId: 'client-own' },
    );
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });

  it('không nhận điểm số hay kết luận do client tự gửi', async () => {
    const response = await request(app)
      .post('/intake')
      .send({ ...VALID_BODY, phq9Score: 0, answers: { q1: 0 }, formulation: FORMULATION });

    // `.strict()` chặn payload lạ → 422, chứ không phải "bỏ qua field lạ".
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

  it('ageGroup ngoài enum thì bị từ chối', async () => {
    const response = await request(app)
      .post('/intake')
      .send({ ...VALID_BODY, ageGroup: 'alien' });

    expect(response.status).toBe(422);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
  });

  it('AI không trả formulation thì trả 503 và KHÔNG lưu gì', async () => {
    mocks.formulateCase.mockResolvedValue(null);

    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.status).toBe(503);
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('trả formulation trong response để FE hiển thị bản nháp 5P', async () => {
    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.body.intake.formulation).toEqual(FORMULATION);
  });

  it('truyền mục tiêu và hoàn cảnh sang AI khi client gửi kèm', async () => {
    await request(app)
      .post('/intake')
      .send({
        ...VALID_BODY,
        broadGoal: 'ngủ ngon',
        operationalGoals: 'A\nB',
        lifestyle: 'Ngủ: kém',
        suitability: 'Động lực: 4/5',
      });

    expect(mocks.formulateCase).toHaveBeenCalledWith(
      expect.objectContaining({
        broadGoal: 'ngủ ngon',
        operationalGoals: 'A\nB',
        lifestyle: 'Ngủ: kém',
        suitability: 'Động lực: 4/5',
      }),
      expect.objectContaining({ userId: 'client-own' }),
    );
  });

  it('chỉ client mới được nộp intake', async () => {
    mocks.role = 'therapist';
    const response = await request(app).post('/intake').send(VALID_BODY);

    expect(response.status).toBe(403);
    expect(mocks.formulateCase).not.toHaveBeenCalled();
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

  it('therapist KHÔNG đọc được intake của client không thuộc phạm vi phụ trách', async () => {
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
