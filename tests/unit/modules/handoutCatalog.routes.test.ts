/**
 * HTTP-level tests for `/handout-catalog` (supertest + the real router).
 *
 * Auth and the clinical rate limiter are mocked (like the other route tests)
 * so we exercise routing, validation, DTO shaping and error mapping. The DB is
 * a fake Drizzle client; real filtering is covered by the MSSQL suite.
 *
 * Response envelopes pinned here:
 *  - GET  /      → `{ handouts: [...] }`
 *  - GET  /:id   → `{ handout }`
 *  - POST /      → 201 `{ handout }`
 *  - PUT  /:id   → `{ handout }`
 *  - DELETE /:id → 204, empty body
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppError } from '../../../src/core/errors/AppError.js';
import type { Db } from '../../../src/database/db.js';
import { createHandoutCatalogRouter } from '../../../src/modules/handout-catalog/presentation/handoutCatalog.routes.js';

const mocks = vi.hoisted(() => ({ role: 'therapist', userId: 'u-actor' }));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: mocks.userId,
      role: mocks.role as 'therapist',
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
}));

const ACTOR = 'u-actor';

const FIELDS = [
  { id: 'field-1', label: 'Tình huống', type: 'textarea', required: true },
  { id: 'field-2', label: 'Suy nghĩ', type: 'textarea', required: true },
];

const MODERN_LAYOUT = {
  type: 'table',
  tables: [
    {
      id: 'table-1',
      title: 'Bảng 1',
      columns: FIELDS.map((field) => ({ id: field.id, label: field.label })),
      rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['field-1', 'field-2'] }],
    },
  ],
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'hd-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    title: 'Bài tập',
    category: 'general',
    duration: null,
    source: null,
    description: null,
    fields: null,
    fileUrl: null,
    filePublicId: null,
    fileName: null,
    fileSize: null,
    fileMime: null,
    scope: 'personal',
    createdById: ACTOR,
    version: 1,
    ...overrides,
  };
}

let selectQueue: unknown[][];
let updateOutput: Record<string, unknown> | null;
const insertCalls: { table: unknown; values: Record<string, unknown> }[] = [];
const updateCalls: Record<string, unknown>[] = [];

function selectChain(): Record<string, unknown> {
  const chain: Record<string, unknown> = {
    top: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(selectQueue.shift() ?? []).then(resolve, reject),
  };
  return chain;
}

const db = {
  select: vi.fn(() => selectChain()),
  insert: vi.fn((table: unknown) => ({
    output: () => ({
      values: (values: Record<string, unknown>) => {
        insertCalls.push({ table, values });
        return Promise.resolve([row(values)]);
      },
    }),
    values: (values: Record<string, unknown>) => {
      insertCalls.push({ table, values });
      return Promise.resolve();
    },
  })),
  update: vi.fn(() => ({
    set: (values: Record<string, unknown>) => {
      updateCalls.push(values);
      return {
        where: () => ({
          output: () => Promise.resolve(updateOutput ? [{ ...updateOutput, ...values }] : []),
          then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
            Promise.resolve({ rowsAffected: [1] }).then(resolve, reject),
        }),
      };
    },
  })),
} as unknown as Db;

const app = express();
app.use(express.json());
app.use('/handout-catalog', createHandoutCatalogRouter(db));
app.use((err: AppError, _req: Request, res: Response, _next: NextFunction) => {
  res.status(err.status ?? 500).json({ code: err.code ?? 'INTERNAL_ERROR', message: err.message });
});

beforeEach(() => {
  vi.clearAllMocks();
  selectQueue = [];
  updateOutput = null;
  insertCalls.length = 0;
  updateCalls.length = 0;
  mocks.role = 'therapist';
  mocks.userId = ACTOR;
});

describe('GET /handout-catalog', () => {
  it('returns the { handouts } envelope with canEdit per row', async () => {
    selectQueue = [
      [
        row({ id: 'hd-global', scope: 'global', createdById: null }),
        row({ id: 'hd-own' }),
      ],
    ];
    const res = await request(app).get('/handout-catalog');
    expect(res.status).toBe(200);
    expect(res.body.handouts.map((h: { id: string }) => h.id)).toEqual(['hd-global', 'hd-own']);
    expect(res.body.handouts[0].canEdit).toBe(false);
    expect(res.body.handouts[1].canEdit).toBe(true);
  });

  it('lets an admin edit global rows in the DTO', async () => {
    mocks.role = 'admin';
    selectQueue = [[row({ scope: 'global', createdById: null })]];
    const res = await request(app).get('/handout-catalog');
    expect(res.body.handouts[0].canEdit).toBe(true);
  });
});

describe('GET /handout-catalog/:id', () => {
  it('returns the { handout } envelope including the parsed layout', async () => {
    selectQueue = [[row({ fields: JSON.stringify({ fields: FIELDS, layout: MODERN_LAYOUT }) })]];
    const res = await request(app).get('/handout-catalog/hd-1');
    expect(res.status).toBe(200);
    expect(res.body.handout.layout).toEqual(MODERN_LAYOUT);
    expect(res.body.handout.fields).toEqual(FIELDS);
  });

  it('maps a missing handout to 404', async () => {
    selectQueue = [[]];
    expect((await request(app).get('/handout-catalog/missing')).status).toBe(404);
  });
});

describe('POST /handout-catalog', () => {
  it('creates a personal handout and returns 201', async () => {
    const res = await request(app)
      .post('/handout-catalog')
      .send({ title: 'Mới', fields: FIELDS, layout: MODERN_LAYOUT });

    expect(res.status).toBe(201);
    expect(res.body.handout.scope).toBe('personal');
    expect(res.body.handout.canEdit).toBe(true);
    const created = insertCalls.find((call) => call.values.scope === 'personal');
    expect(JSON.parse(created?.values.fields as string)).toEqual({ fields: FIELDS, layout: MODERN_LAYOUT });
  });

  it('records an audit log for the create', async () => {
    await request(app).post('/handout-catalog').send({ title: 'Mới' });
    const audit = insertCalls.find((call) => call.values.entity === 'handout_definition');
    expect(audit?.values.action).toBe('create');
  });

  it('rejects an empty title (422)', async () => {
    expect((await request(app).post('/handout-catalog').send({ title: '' })).status).toBe(422);
  });

  it('rejects unknown body keys (422, strict schema)', async () => {
    expect(
      (await request(app).post('/handout-catalog').send({ title: 'x', scope: 'global' })).status,
    ).toBe(422);
  });

  it('rejects a layout with an unknown field id (422)', async () => {
    const res = await request(app)
      .post('/handout-catalog')
      .send({
        title: 'x',
        fields: FIELDS,
        layout: {
          type: 'table',
          tables: [
            {
              id: 'table-1',
              title: '',
              columns: [{ id: 'col-1', label: 'Bịa' }],
              rows: [{ id: 'row-1', label: 'Dòng 1', cells: ['invented'] }],
            },
          ],
        },
      });
    expect(res.status).toBe(422);
  });

  it('rejects a malformed legacy layout from the FE (422)', async () => {
    const res = await request(app)
      .post('/handout-catalog')
      .send({ title: 'x', fields: FIELDS, layout: { type: 'table', columns: 'nope' } });
    expect(res.status).toBe(422);
  });

  it('accepts the FE legacy columns/rows layout', async () => {
    const res = await request(app)
      .post('/handout-catalog')
      .send({
        title: 'x',
        fields: FIELDS,
        layout: {
          type: 'table',
          columns: FIELDS.map((field) => ({ id: field.id, label: field.label })),
          rows: [{ id: 'row-1', label: 'Dòng 1' }],
        },
      });
    expect(res.status).toBe(201);
  });
});

describe('PUT /handout-catalog/:id', () => {
  it('updates and returns the { handout } envelope', async () => {
    const existing = row();
    selectQueue = [[existing]];
    updateOutput = existing;
    const res = await request(app).put('/handout-catalog/hd-1').send({ title: 'Đã sửa' });
    expect(res.status).toBe(200);
    expect(res.body.handout.title).toBe('Đã sửa');
    expect(res.body.handout.version).toBe(2);
  });

  it('rejects a counselor editing a global handout (403)', async () => {
    selectQueue = [[row({ scope: 'global', createdById: null })]];
    expect((await request(app).put('/handout-catalog/hd-1').send({ title: 'x' })).status).toBe(403);
  });

  it('maps a missing handout to 404', async () => {
    selectQueue = [[]];
    expect((await request(app).put('/handout-catalog/missing').send({ title: 'x' })).status).toBe(404);
  });
});

describe('DELETE /handout-catalog/:id', () => {
  it('soft-deletes and returns 204 with an empty body', async () => {
    selectQueue = [[row()]];
    const res = await request(app).delete('/handout-catalog/hd-1');
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(updateCalls[0]?.deletedAt).toEqual(expect.any(String));
  });

  it('records an audit archive entry', async () => {
    selectQueue = [[row()]];
    await request(app).delete('/handout-catalog/hd-1');
    const audit = insertCalls.find((call) => call.values.entity === 'handout_definition');
    expect(audit?.values.action).toBe('archive');
  });

  it('rejects a counselor deleting a global handout (403)', async () => {
    selectQueue = [[row({ scope: 'global', createdById: null })]];
    expect((await request(app).delete('/handout-catalog/hd-1')).status).toBe(403);
  });

  it('maps an already-deleted handout to 404', async () => {
    selectQueue = [[]];
    expect((await request(app).delete('/handout-catalog/hd-1')).status).toBe(404);
  });
});
