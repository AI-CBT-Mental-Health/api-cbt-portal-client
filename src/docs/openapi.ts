/**
 * OpenAPI 3.1 spec cho MIND API.
 *
 * Spec viet tay thay vi sinh tu Zod de giu duoc phan mo ta tieng Viet
 * theo dung nguon: Provider Guide (VA MIRECC 2021) + Therapist Guide (2008).
 * Khi them endpoint moi, nho bo sung vao day — UI tai /api/docs lay tu
 * file nay.
 */

export interface OpenApiSpec {
  openapi: string;
  info: { title: string; version: string; description: string; contact?: { name: string } };
  servers: Array<{ url: string; description: string }>;
  tags: Array<{ name: string; description: string }>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, unknown>;
    responses: Record<string, unknown>;
  };
  paths: Record<string, Record<string, unknown>>;
}

const errorResponse = {
  description: 'Loi',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
    },
  },
};

const jsonBody = (schema: unknown) => ({
  required: true,
  content: { 'application/json': { schema } },
});

const okJson = (schema: unknown, description = 'OK') => ({
  description,
  content: { 'application/json': { schema } },
});

const arrayOf = (ref: string) => ({
  type: 'object',
  properties: { items: { type: 'array', items: { $ref: ref } } },
});

const clinicalResource = (name: string, entityRef: string, writeRoles: string[]) => ({
  get: {
    tags: ['Clinical'],
    summary: `Danh sach ${name} cua client`,
    security: [{ bearerAuth: [] }],
    parameters: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'Client id',
      },
    ],
    responses: { 200: okJson(arrayOf(entityRef)), 401: errorResponse, 404: errorResponse },
  },
  post: {
    tags: ['Clinical'],
    summary: `Tao ${name}`,
    description: `Chi role ${writeRoles.join(', ')} duoc ghi du lieu lam sang nay.`,
    security: [{ bearerAuth: [] }],
    parameters: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'Client id',
      },
    ],
    requestBody: jsonBody({ type: 'object', additionalProperties: true }),
    responses: {
      201: okJson({ $ref: entityRef }, 'Da tao'),
      403: errorResponse,
      422: errorResponse,
    },
  },
});

export const openApiSpec: OpenApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'MIND API',
    version: '1.0.0',
    description: [
      'Backend cho nen tang Brief CBT — Express 5 + TypeORM 1.x + MS SQL Server 2022.',
      '',
      '**Nguon domain** — toan bo logic cham diem va dinh huong lam sang bam theo:',
      '- *A Provider\u2019s Guide to Brief CBT* (VA MIRECC, 2021): PHQ-9 / GAD-7 / C-SSRS,',
      '  curriculum Appendix B, Case Conceptualization p.30, 11 cognitive distortions, Safety Plan p.47.',
      '- *A Therapist\u2019s Guide to Brief CBT* (2008): 14 module, SOLVED, Thought Record 7 cot.',
      '',
      '**Luu y an toan** — Brief CBT khong phai la can thi\u1ec7p kh\u1ee9ng ho\u1ea3ng.',
      'Benh nhan dang trong crisis phai duoc \u1ed5n \u0111\u1ecbnh tru\u1edbc. Xem `GET /crisis/note`.',
    ].join('\n'),
  },
  servers: [
    { url: 'http://localhost:3000/api/v1', description: 'Local dev' },
    { url: 'http://localhost:3000/api/v1', description: 'Docker compose' },
  ],
  tags: [
    { name: 'Auth', description: 'Dang nhap / dang xuat / refresh token' },
    { name: 'Content', description: '20 resource doc public (marketing + course)' },
    { name: 'Counselors', description: 'Danh sach chuyen vien + xep hang 7 trong so' },
    { name: 'Clinical', description: 'Du lieu lam sang phia benh nhan' },
    { name: 'Treatment', description: 'Curriculum, enrollment, buoi ke tiep' },
    { name: 'Schedule', description: 'Lich buoi hen + quy tac lap lai' },
    { name: 'Quiz', description: 'Ngan hang cau hoi, gan bai, cham diem 14 loai' },
    { name: 'Crisis', description: 'Hotline, safety plan, phat hien khung hoang' },
    { name: 'Alerts', description: 'Canh bao an toan + triage' },
    { name: 'Audit', description: 'Audit trail (chi supervisor + admin)' },
    { name: 'Dashboard', description: 'Chi so theo tung role' },
    { name: 'Health', description: 'Healthcheck' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: {
                type: 'string',
                enum: [
                  'VALIDATION_ERROR',
                  'UNAUTHENTICATED',
                  'INVALID_CREDENTIALS',
                  'TOKEN_EXPIRED',
                  'FORBIDDEN',
                  'NOT_FOUND',
                  'CONFLICT',
                  'ACCOUNT_LOCKED',
                  'ACCOUNT_INACTIVE',
                  'RATE_LIMITED',
                  'PAYLOAD_TOO_LARGE',
                  'INTERNAL_ERROR',
                  'DATABASE_ERROR',
                  'CRITICAL_RISK',
                  'INVALID_STATE_TRANSITION',
                ],
              },
              message: { type: 'string' },
              details: {},
            },
          },
        },
      },
      Severity: {
        type: 'string',
        enum: ['minimal', 'mild', 'moderate', 'moderately-severe', 'severe'],
        description: 'Bang do luong PHQ-9 (Kroenke & Spitzer).',
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['email', 'password', 'fullName', 'role'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
          fullName: { type: 'string' },
          phone: { type: 'string' },
          role: { type: 'string', enum: ['client', 'therapist'] },
        },
      },
      AuthResult: {
        type: 'object',
        properties: {
          user: { $ref: '#/components/schemas/User' },
          accessToken: { type: 'string' },
          refreshToken: { type: 'string' },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'c-001' },
          email: { type: 'string' },
          fullName: { type: 'string' },
          role: { type: 'string', enum: ['client', 'therapist', 'supervisor', 'admin'] },
          status: { type: 'string', enum: ['active', 'inactive', 'locked'] },
        },
      },
      Answers: {
        type: 'object',
        description: 'Map `q1..q9` -> 0-3 (0 = khong bao gio, 3 = gan nhat het tuan).',
        additionalProperties: { type: 'integer', minimum: 0, maximum: 3 },
        example: { q1: 2, q2: 1, q3: 3, q4: 1, q5: 2, q6: 1, q7: 2, q8: 1, q9: 0 },
      },
      Phq9Result: {
        type: 'object',
        properties: {
          score: { type: 'integer', minimum: 0, maximum: 27 },
          severity: { $ref: '#/components/schemas/Severity' },
          crisis: {
            type: 'boolean',
            description:
              'true khi cau 9 > 0. Provider Guide: bat buoc can thi\u1ec7p khu ng hoang.',
          },
          responseRate: { type: 'number' },
          items: { type: 'array', items: { type: 'object' } },
          assessmentId: { type: 'string' },
        },
      },
      Gad7Result: {
        type: 'object',
        properties: {
          score: { type: 'integer', minimum: 0, maximum: 21 },
          severity: { $ref: '#/components/schemas/Severity' },
          items: { type: 'array', items: { type: 'object' } },
          assessmentId: { type: 'string' },
        },
      },
      SafetyPlan: {
        type: 'object',
        description: 'Stanley-Brown 6 buoc (Provider Guide p.47, p.135).',
        required: ['clientId'],
        properties: {
          clientId: { type: 'string' },
          warningSigns: { type: 'array', items: { type: 'string' }, description: 'Buoc 1' },
          internalCoping: { type: 'array', items: { type: 'string' }, description: 'Buoc 2' },
          socialDistractions: { type: 'array', items: { type: 'string' }, description: 'Buoc 3' },
          supportContacts: { type: 'array', items: { type: 'string' }, description: 'Buoc 4' },
          professionalContacts: { type: 'array', items: { type: 'string' }, description: 'Buoc 5' },
          lethalMeans: { type: 'array', items: { type: 'string' }, description: 'Buoc 6' },
          reasonsToLive: { type: 'array', items: { type: 'string' } },
          location: { type: 'string' },
          emergencyContact: { type: 'string' },
        },
      },
      CrisisDetection: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['none', 'low', 'medium', 'high'] },
          flaggedTerms: { type: 'array', items: { type: 'string' } },
          recommendation: {
            type: 'string',
            enum: ['normal-matching', 'priority-matching', 'crisis-hotline'],
          },
          actions: { type: 'array', items: { type: 'object' } },
          hotlines: { type: 'array', items: { type: 'object' } },
          hardBlock: { type: 'boolean', description: 'true khi severity = high' },
        },
      },
      CounselorRanked: {
        type: 'object',
        properties: {
          counselor: { type: 'object' },
          score: { type: 'number' },
          eligible: { type: 'boolean' },
          reasons: { type: 'array', items: { type: 'string' } },
        },
      },
      Phq9Assessment: { type: 'object', additionalProperties: true },
      Phq9Response: { type: 'object', additionalProperties: true },
      Gad7Assessment: { type: 'object', additionalProperties: true },
      Gad7Response: { type: 'object', additionalProperties: true },
      SuicideRiskAssessment: {
        type: 'object',
        description: 'C-SSRS (Provider Guide p.57). Client KHONG duoc tu cham diem.',
        properties: {
          clientId: { type: 'string' },
          ideation: { type: 'boolean' },
          intent: { type: 'boolean' },
          plan: { type: 'boolean' },
          hopelessness: { type: 'boolean' },
          reasonsForLiving: { type: 'boolean' },
          riskLevel: { type: 'string', enum: ['low', 'moderate', 'high'] },
        },
      },
      ThoughtRecord: { type: 'object', additionalProperties: true },
      AbcRecord: { type: 'object', additionalProperties: true },
      BehavioralActivation: { type: 'object', additionalProperties: true },
      MoodLog: { type: 'object', additionalProperties: true },
      ProblemSolvingRecord: { type: 'object', additionalProperties: true },
      RelaxationPracticeLog: { type: 'object', additionalProperties: true },
      CaseConceptualization: { type: 'object', additionalProperties: true },
      ProblemListItem: { type: 'object', additionalProperties: true },
    },
    responses: {
      BadRequest: {
        description: 'Yeu cau khong hop le',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      Unauthorized: {
        description: 'Chua xac thuc hoac token het han',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      Forbidden: {
        description: 'Khong du quyen cho role hien tai',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      NotFound: {
        description: 'Khong tim thay tai nguyen',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      Conflict: {
        description: 'Xung dot du lieu',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
    },
  },
  paths: {
    // ─── Auth ────────────────────────────────────────────────────────
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Dang ky tai khoan moi',
        description:
          'Chi cho phep `client` hoac `therapist`. Supervisor/admin chi duoc tao qua seed.',
        requestBody: jsonBody({ $ref: '#/components/schemas/RegisterRequest' }),
        responses: {
          201: okJson({ $ref: '#/components/schemas/AuthResult' }, 'Da tao'),
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Dang nhap bang email + mat khau',
        description: 'Sai 5 lan lien tiep se khoa tai khoan 15 phut.',
        requestBody: jsonBody({ $ref: '#/components/schemas/LoginRequest' }),
        responses: {
          200: okJson({ $ref: '#/components/schemas/AuthResult' }),
          401: errorResponse,
          423: errorResponse,
        },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotating refresh token',
        requestBody: jsonBody({
          type: 'object',
          required: ['refreshToken'],
          properties: { refreshToken: { type: 'string' } },
        }),
        responses: { 200: okJson({ $ref: '#/components/schemas/AuthResult' }), 401: errorResponse },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Thu hoi refresh token',
        requestBody: jsonBody({
          type: 'object',
          required: ['refreshToken'],
          properties: { refreshToken: { type: 'string' } },
        }),
        responses: { 204: { description: 'Da thu hoi' } },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Thong tin user hien tai',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ $ref: '#/components/schemas/User' }), 401: errorResponse },
      },
    },

    // ─── Health ──────────────────────────────────────────────────────
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Liveness',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/health/ready': {
      get: {
        tags: ['Health'],
        summary: 'Readiness (keiem tra DB)',
        responses: { 200: okJson({ type: 'object' }), 503: errorResponse },
      },
    },

    // ─── Content (20 resource) ───────────────────────────────────────
    '/articles': {
      get: {
        tags: ['Content'],
        summary: 'Danh sach bai viet',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/courses': {
      get: {
        tags: ['Content'],
        summary: 'Chuong trinh tri lieu tren landing (doc tu treatment_curricula)',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    // ─── Admin ghi chương trình giảng dạy landing ─────────────────────────────────
    // Phase E: bảng `courses` marketing đã gộp vào `treatment_curricula`
    // (`is_listing = 1`). Write path nằm ở router riêng (không dùng allowlist
    // bảng 1-1 của `contentAdmin.routes.ts`) nhưng giữ **đúng tên field cũ**
    // → FE không phải sửa.
    '/content-admin/courses': {
      post: {
        tags: ['Content'],
        summary: 'Tao khoa hoc landing moi',
        description: [
          'Ghi vao `treatment_curricula` voi `is_listing = 1`, `scope = global`.',
          '`scope` va `isListing` do server quyet dinh — gui them se bi 422 (mass-assignment).',
          'Chi role `admin` / `supervisor` duoc ghi.',
        ].join('\n'),
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string', maxLength: 500 },
            subtitle: { type: 'string', nullable: true },
            description: { type: 'string', nullable: true, description: 'Ghi vao cot `summary`' },
            image: { type: 'string', nullable: true },
            imagePublicId: { type: 'string', nullable: true },
            price: { type: 'integer', minimum: 0, default: 0 },
            priceLabel: { type: 'string', nullable: true },
            originalPrice: { type: 'string', nullable: true },
            category: { type: 'string', nullable: true },
            level: { type: 'string', nullable: true },
            duration: {
              type: 'string',
              nullable: true,
              description: 'Ghi vao cot `duration_label`',
            },
            sessions: {
              type: 'integer',
              nullable: true,
              description: 'Ghi vao cot `session_count`',
            },
            outcomes: { type: 'array', items: { type: 'string' }, nullable: true },
            certificate: { type: 'boolean', default: false },
            featured: { type: 'boolean', default: false },
            counselorId: {
              type: 'string',
              nullable: true,
              description: 'Ghi vao cot `marketing_counselor_id`',
            },
          },
        }),
        responses: {
          201: okJson({ type: 'object' }, 'Da tao'),
          401: errorResponse,
          403: errorResponse,
          422: errorResponse,
        },
      },
    },
    '/content-admin/courses/{id}': {
      put: {
        tags: ['Content'],
        summary: 'Sua khoa hoc landing',
        description: [
          'Chi doc duoc row `is_listing = 1`. Curriculum lam sang (`is_listing = 0`) tra 404.',
          'Field khong gui trong body giu nguyen gia tri cu (partial update).',
        ].join('\n'),
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({ type: 'object', additionalProperties: true }),
        responses: {
          200: okJson({ type: 'object' }),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          422: errorResponse,
        },
      },
      delete: {
        tags: ['Content'],
        summary: 'Xoa mem khoa hoc landing',
        description: 'Soft delete — dat `deleted_at`. Khoa da enroll van giu du lieu.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          204: { description: 'Da xoa' },
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    '/content-admin/courses/bulk-delete': {
      post: {
        tags: ['Content'],
        summary: 'Xoa mem hang loat khoa hoc landing',
        description: [
          'Soft delete nhieu khoa hoc landing trong MOT request.',
          'Dung 1 request thay vi N request `DELETE /{id}`: `clinicalLimiter` cho phep 30 req / 15 phut,',
          'goi N lan se cham tran va bi 429 giua chung, de lai trang thai nua doi.',
          'Ghi MOT audit record cho ca batch (`entity_id = "bulk:<count>"`, danh sach id trong `metadata`).',
          'Chi doc va xoa row `is_listing = 1`. Id da xoa truoc do bi bo qua (idempotent).',
        ].join('\n'),
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['ids'],
          properties: {
            ids: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: { type: 'string', minLength: 1 },
            },
          },
        }),
        responses: {
          204: { description: 'Da xoa' },
          401: errorResponse,
          403: errorResponse,
          422: errorResponse,
        },
      },
    },
    '/crisis-resources': {
      get: {
        tags: ['Content'],
        summary: 'Duong day khan cap',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/handouts': {
      get: {
        tags: ['Content'],
        summary: '18 worksheet/form tu Provider Guide',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/question-bank': {
      get: {
        tags: ['Content'],
        summary: 'Ngan hang cau hoi global',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/faq': {
      get: {
        tags: ['Content'],
        summary: 'Cau hoi thuong gap',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/how-it-works': {
      get: {
        tags: ['Content'],
        summary: 'Quy trinh 4 buoc',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/partners': {
      get: {
        tags: ['Content'],
        summary: 'Doi tac',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/stats': {
      get: {
        tags: ['Content'],
        summary: 'Chi so nen tang',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/testimonials': {
      get: {
        tags: ['Content'],
        summary: 'Cam nhan benh nhan',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/admins': {
      get: {
        tags: ['Content'],
        summary: 'Danh sach admin',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },

    // ─── Counselors ──────────────────────────────────────────────────
    '/counselors': {
      get: {
        tags: ['Counselors'],
        summary: 'Danh sach chuyen vien',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/counselors/match/ranked': {
      get: {
        tags: ['Counselors'],
        summary: 'Xep hang counselor theo 7 trong so',
        description: [
          'Soft penalty — KHONG loai counselor khoi danh sach.',
          'Client dang crisis: counselor thieu `crisisCompetent` bi tru diem, khong bi loai.',
          'PHQ-9 >= 20: counselor co `maxSeverity` thap bi tru diem theo do lech ngu vien.',
          'Moi truong hop deu van tra ve danh sach xep hang (co the rong neu he thong chua co du lieu).',
        ].join('\n'),
        parameters: [
          { name: 'phq9Score', in: 'query', schema: { type: 'integer', minimum: 0, maximum: 27 } },
          { name: 'crisis', in: 'query', schema: { type: 'boolean' } },
          { name: 'populations', in: 'query', schema: { type: 'string' }, description: 'CSV' },
          { name: 'specialtyNeeded', in: 'query', schema: { type: 'string' }, description: 'CSV' },
          { name: 'preferredFormat', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 5 } },
        ],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/counselors/curricula/recommended': {
      get: {
        tags: ['Counselors'],
        summary: 'Goi y curriculum cho client',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },

    // ─── Clinical ────────────────────────────────────────────────────
    '/clients/{id}/phq9': clinicalResource(
      'PHQ-9 assessments',
      '#/components/schemas/Phq9Assessment',
      ['client', 'therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/gad7': clinicalResource(
      'GAD-7 assessments',
      '#/components/schemas/Gad7Assessment',
      ['client', 'therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/suicide-risk': clinicalResource(
      'C-SSRS assessments',
      '#/components/schemas/SuicideRiskAssessment',
      ['therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/thought-records': clinicalResource(
      'Thought records',
      '#/components/schemas/ThoughtRecord',
      ['client', 'therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/abc-records': clinicalResource('ABC records', '#/components/schemas/AbcRecord', [
      'client',
      'therapist',
      'supervisor',
      'admin',
    ]),
    '/clients/{id}/behavioral-activations': clinicalResource(
      'Behavioral activation',
      '#/components/schemas/BehavioralActivation',
      ['client', 'therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/mood-logs': clinicalResource('Mood logs', '#/components/schemas/MoodLog', [
      'client',
      'therapist',
      'supervisor',
      'admin',
    ]),
    '/clients/{id}/problem-solving': clinicalResource(
      'SOLVED records',
      '#/components/schemas/ProblemSolvingRecord',
      ['client', 'therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/relaxation': clinicalResource(
      'Relaxation logs',
      '#/components/schemas/RelaxationPracticeLog',
      ['client', 'therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/case-conceptualization': clinicalResource(
      'Case conceptualization',
      '#/components/schemas/CaseConceptualization',
      ['therapist', 'supervisor', 'admin'],
    ),
    '/clients/{id}/problem-list': clinicalResource(
      'Problem list',
      '#/components/schemas/ProblemListItem',
      ['therapist', 'supervisor', 'admin'],
    ),

    '/clients/{id}/phq9/score': {
      post: {
        tags: ['Clinical'],
        summary: 'Cham diem PHQ-9',
        description: 'Tra ve score, severity, va `crisis=true` khi cau 9 > 0.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({
          type: 'object',
          required: ['answers'],
          properties: {
            answers: { $ref: '#/components/schemas/Answers' },
            sessionId: { type: 'string', nullable: true },
          },
        }),
        responses: {
          201: okJson({ $ref: '#/components/schemas/Phq9Result' }, 'Da luu'),
          404: errorResponse,
          422: errorResponse,
        },
      },
    },
    '/clients/{id}/gad7/score': {
      post: {
        tags: ['Clinical'],
        summary: 'Cham diem GAD-7',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({
          type: 'object',
          required: ['answers'],
          properties: {
            answers: {
              type: 'object',
              additionalProperties: { type: 'integer', minimum: 0, maximum: 3 },
              example: { q1: 1, q2: 2, q3: 1, q4: 2, q5: 1, q6: 2, q7: 1 },
            },
            sessionId: { type: 'string', nullable: true },
          },
        }),
        responses: { 201: okJson({ $ref: '#/components/schemas/Gad7Result' }), 422: errorResponse },
      },
    },
    '/clients/{id}/safety-plan': {
      get: {
        tags: ['Clinical'],
        summary: 'Safety Plan dang active',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: okJson({ type: 'object' }) },
      },
      put: {
        tags: ['Clinical'],
        summary: 'Luu Safety Plan (upsert)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({
          type: 'object',
          properties: {
            warningSigns: { type: 'array', items: { type: 'string' } },
            internalCoping: { type: 'array', items: { type: 'string' } },
            socialDistractions: { type: 'array', items: { type: 'string' } },
            supportContacts: { type: 'array', items: { type: 'string' } },
            professionalContacts: { type: 'array', items: { type: 'string' } },
            lethalMeans: { type: 'array', items: { type: 'string' } },
            reasonsToLive: { type: 'array', items: { type: 'string' } },
            location: { type: 'string' },
            emergencyContact: { type: 'string' },
          },
        }),
        responses: { 200: okJson({ type: 'object' }), 404: errorResponse },
      },
    },
    '/clients/{id}/crisis/detect': {
      post: {
        tags: ['Crisis'],
        summary: 'Quet noi dung benh nhan de phat hien khung hoang',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({
          type: 'object',
          properties: { text: { type: 'string' }, location: { type: 'string' } },
        }),
        responses: { 200: okJson({ $ref: '#/components/schemas/CrisisDetection' }) },
      },
    },

    // ─── Treatment ───────────────────────────────────────────────────
    '/curricula': {
      get: {
        tags: ['Treatment'],
        summary: 'Danh sach curriculum',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
      post: {
        tags: ['Treatment'],
        summary: 'Tao curriculum rieng (counselor)',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({ type: 'object', additionalProperties: true }),
        responses: { 201: okJson({ type: 'object' }), 403: errorResponse },
      },
    },
    '/curricula/templates': {
      get: {
        tags: ['Treatment'],
        summary: 'Curriculum mau',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/curricula/recommended': {
      get: {
        tags: ['Treatment'],
        summary: 'Goi y curriculum (diem severity 40 + specialty 30 + pop 20 + format 10)',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/curricula/{id}': {
      get: {
        tags: ['Treatment'],
        summary: 'Chi tiet curriculum',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: okJson({ type: 'object' }), 404: errorResponse },
      },
    },
    '/curricula/{id}/next': {
      get: {
        tags: ['Treatment'],
        summary: 'Buoi ke tiep + progress',
        description: 'KHONG gan bai tap — bai tap phu thuoc benh nhan va do bac si quyet dinh.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'clientId', in: 'query', schema: { type: 'string' } },
        ],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/curricula/enroll': {
      post: {
        tags: ['Treatment'],
        summary: 'Keo lai benh nhan vao curriculum',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['curriculumId', 'clientId'],
          properties: {
            curriculumId: { type: 'string' },
            clientId: { type: 'string' },
            counselorId: { type: 'string' },
          },
        }),
        responses: { 201: okJson({ type: 'object' }) },
      },
    },

    // ─── Schedule ────────────────────────────────────────────────────
    '/schedule/sessions': {
      get: {
        tags: ['Schedule'],
        summary: 'Lich buoi hen',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
      post: {
        tags: ['Schedule'],
        summary: 'Dat lich moi (ho tro lap lai)',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['scheduledAt'],
          properties: {
            scheduledAt: { type: 'string', format: 'date-time' },
            clientId: { type: 'string' },
            counselorId: { type: 'string' },
            recurringRuleId: { type: 'string' },
          },
        }),
        responses: { 201: okJson({ type: 'object' }) },
      },
    },
    '/schedule/sessions/{id}': {
      patch: {
        tags: ['Schedule'],
        summary: 'Chinh lich',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({ type: 'object', additionalProperties: true }),
        responses: { 200: okJson({ type: 'object' }), 404: errorResponse },
      },
      delete: {
        tags: ['Schedule'],
        summary: 'Huy lich (soft delete)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 204: { description: 'Da huy' } },
      },
    },
    '/schedule/recurring-rules': {
      get: {
        tags: ['Schedule'],
        summary: 'Quy tac lap lai',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },

    // ─── Quiz ────────────────────────────────────────────────────────
    '/quizzes': {
      get: {
        tags: ['Quiz'],
        summary: 'Danh sach quiz',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
      post: {
        tags: ['Quiz'],
        summary: 'Tao quiz kem 14 loai cau',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({ type: 'object', additionalProperties: true }),
        responses: { 201: okJson({ type: 'object' }) },
      },
    },
    '/quizzes/assignments': {
      get: {
        tags: ['Quiz'],
        summary: 'Bai duoc gan',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/quizzes/assign': {
      post: {
        tags: ['Quiz'],
        summary: 'Gan bai cho client',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['quizId', 'clientId'],
          properties: {
            quizId: { type: 'string' },
            clientId: { type: 'string' },
            dueDate: { type: 'string', format: 'date-time' },
          },
        }),
        responses: { 201: okJson({ type: 'object' }) },
      },
    },
    '/quizzes/{id}': {
      get: {
        tags: ['Quiz'],
        summary: 'Lay cau hoi de lam bai (da che dap an)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: okJson({ type: 'object' }), 403: errorResponse },
      },
    },
    '/quizzes/submit': {
      post: {
        tags: ['Quiz'],
        summary: 'Nop bai va cham diem',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['assignmentId', 'answers'],
          properties: {
            assignmentId: { type: 'string' },
            answers: { type: 'object', additionalProperties: true },
          },
        }),
        responses: { 201: okJson({ type: 'object' }) },
      },
    },

    // ─── Crisis ──────────────────────────────────────────────────────
    '/crisis/hotlines': {
      get: {
        tags: ['Crisis'],
        summary: 'Duong day khan cap (public)',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/crisis/note': {
      get: {
        tags: ['Crisis'],
        summary: 'Canh bao: Brief CBT khong phai can thi\u1ec7p khu ng hoang',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/crisis/detect': {
      post: {
        tags: ['Crisis'],
        summary: 'Quet noi dung de phat hien khung hoang',
        description: 'Quet keyword co dau tieng Viet. Severity `high` -> `hardBlock=true`.',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['text'],
          properties: { text: { type: 'string' }, location: { type: 'string' } },
        }),
        responses: { 200: okJson({ $ref: '#/components/schemas/CrisisDetection' }) },
      },
    },
    '/crisis/safety-plan': {
      post: {
        tags: ['Crisis'],
        summary: 'Tao Safety Plan',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({ $ref: '#/components/schemas/SafetyPlan' }),
        responses: { 201: okJson({ type: 'object' }) },
      },
    },
    '/crisis/safety-plan/{id}': {
      put: {
        tags: ['Crisis'],
        summary: 'Chinh sua Safety Plan',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({ type: 'object', additionalProperties: true }),
        responses: { 200: okJson({ type: 'object' }) },
      },
    },

    // ─── Alerts ──────────────────────────────────────────────────────
    '/alerts': {
      get: {
        tags: ['Alerts'],
        summary: 'Danh sach canh bao',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
      post: {
        tags: ['Alerts'],
        summary: 'Tao canh bao thu cong',
        security: [{ bearerAuth: [] }],
        requestBody: jsonBody({
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string' },
            severity: { type: 'string', enum: ['low', 'medium', 'high'] },
            clientId: { type: 'string' },
          },
        }),
        responses: { 201: okJson({ type: 'object' }) },
      },
    },
    '/alerts/{id}': {
      get: {
        tags: ['Alerts'],
        summary: 'Chi tiet canh bao',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: okJson({ type: 'object' }) },
      },
      patch: {
        tags: ['Alerts'],
        summary: 'Triage canh bao (chi supervisor + admin)',
        description: 'Dong alert bat buoc co `resolutionNotes`.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: jsonBody({
          type: 'object',
          required: ['status'],
          properties: {
            status: { type: 'string', enum: ['pending', 'acknowledged', 'resolved', 'dismissed'] },
            resolutionNotes: { type: 'string' },
          },
        }),
        responses: { 200: okJson({ type: 'object' }), 422: errorResponse },
      },
    },
    '/alerts/stats/triage': {
      get: {
        tags: ['Alerts'],
        summary: 'Thong ke triage',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },

    // ─── Audit ───────────────────────────────────────────────────────
    '/audit': {
      get: {
        tags: ['Audit'],
        summary: 'Doc audit trail',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/audit/entities/{entity}/{entityId}': {
      get: {
        tags: ['Audit'],
        summary: 'Lich su mot record',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'entity', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'entityId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },

    // ─── Dashboard ───────────────────────────────────────────────────
    '/dashboard/stats': {
      get: {
        tags: ['Dashboard'],
        summary: 'Chi so public',
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/dashboard/client': {
      get: {
        tags: ['Dashboard'],
        summary: 'Chi so cua client hien tai',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/dashboard/therapist': {
      get: {
        tags: ['Dashboard'],
        summary: 'Danh sach client duoc giao',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/dashboard/supervisor': {
      get: {
        tags: ['Dashboard'],
        summary: 'Tong quan toan he thong',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/dashboard/client/{id}': {
      get: {
        tags: ['Dashboard'],
        summary: 'Chi tiet client + xu huong PHQ-9',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
    '/dashboard/cohorts': {
      get: {
        tags: ['Dashboard'],
        summary: 'Phan bo muc do + thong ke quiz',
        security: [{ bearerAuth: [] }],
        responses: { 200: okJson({ type: 'object' }) },
      },
    },
  },
};

export default openApiSpec;
