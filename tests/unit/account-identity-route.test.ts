import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/database/db.js';
import type { AppError } from '../../src/core/errors/AppError.js';

vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'therapist-1', role: 'therapist' } as NonNullable<express.Request['user']>;
    next();
  },
}));
vi.mock('../../src/core/http/rateLimit.js', () => ({
  generalLimiter: (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
}));
import { identityDates } from '../../src/modules/account/domain/identityService.js';
import { createAccountRouter } from '../../src/modules/account/presentation/account.routes.js';

const selectWhere = vi.fn();
const updateWhere = vi.fn();
const set = vi.fn(() => ({ where: updateWhere }));
const select = vi.fn(() => ({ from: vi.fn(() => ({ where: selectWhere })) }));
const update = vi.fn(() => ({ set }));

function app() {
  const server = express();
  server.use(express.json());
  const tx = { select, update, execute: vi.fn() };
  server.use(
    '/account',
    createAccountRouter({
      ...tx,
      transaction: (fn: (db: typeof tx) => unknown) => fn(tx),
    } as unknown as Db),
  );
  server.use(
    (err: AppError, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.status || 500).json({ error: { code: err.code, message: err.message } });
    },
  );
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  selectWhere.mockResolvedValue([
    {
      id: 'therapist-1',
      nickname: 'Cô Linh',
      uniqueCode: '@co-linh-2m8q',
      identityConfirmedAt: null,
    },
  ]);
  updateWhere.mockResolvedValue(undefined);
});

describe('POST /account/identity', () => {
  it('calculates independent 7-day and 14-day deadlines from UTC database timestamps', () => {
    expect(
      identityDates({
        identityConfirmedAt: '2026-11-01T00:00:00',
        nicknameChangedAt: '2026-11-02T00:00:00Z',
      }),
    ).toEqual({
      nicknameChangeAvailableAt: '2026-11-09T00:00:00.000Z',
      uniqueCodeChangeAvailableAt: '2026-11-15T00:00:00.000Z',
    });
  });

  it('allows changes after the cooldown and preserves initial confirmation', async () => {
    selectWhere.mockResolvedValue([
      {
        id: 'therapist-1',
        nickname: 'Old',
        uniqueCode: '@old-code',
        identityConfirmedAt: '2026-01-01T00:00:00Z',
      },
    ]);
    const response = await request(app())
      .post('/account/identity')
      .send({ nickname: 'New nickname', uniqueCode: 'new-code' });
    expect(response.status).toBe(200);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        nicknameChangedAt: expect.any(String),
        uniqueCodeChangedAt: expect.any(String),
      }),
    );
    expect(set.mock.calls[0]![0]).not.toHaveProperty('identityConfirmedAt');
  });

  it.each(['co-linh-2m8q', '@co-linh-2m8q', ' @CO-LINH-2M8Q '])(
    'confirms a therapist identity and preserves the canonical handle for %s',
    async (uniqueCode) => {
      const response = await request(app()).post('/account/identity').send({
        nickname: ' Cô Linh ',
        uniqueCode,
      });
      expect(response.status).toBe(200);
      expect(response.body.saved).toBe(true);
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({
          nickname: 'Cô Linh',
          uniqueCode: '@co-linh-2m8q',
          identityConfirmedAt: expect.any(String),
        }),
      );
      expect(selectWhere).toHaveBeenCalled();
    },
  );

  it("rejects another user's canonical handle without updating the account", async () => {
    selectWhere
      .mockResolvedValueOnce([
        {
          id: 'therapist-1',
          nickname: 'Cô Linh',
          uniqueCode: '@old-code',
          identityConfirmedAt: null,
        },
      ])
      .mockResolvedValueOnce([{ id: 'another-user' }]);
    const response = await request(app()).post('/account/identity').send({
      nickname: 'Cô Linh',
      uniqueCode: 'co-linh-2m8q',
    });
    expect(response.status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });

  it('blocks changing an identity again before the cooldown expires', async () => {
    selectWhere.mockResolvedValue([
      {
        id: 'therapist-1',
        nickname: 'Cô Linh',
        uniqueCode: '@old-code',
        identityConfirmedAt: new Date().toISOString(),
      },
    ]);
    const response = await request(app())
      .post('/account/identity')
      .send({ nickname: 'Biệt danh mới', uniqueCode: 'new-code' });
    expect(response.status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });

  it('does not reset the confirmation timestamp for unchanged identity', async () => {
    selectWhere.mockResolvedValue([
      {
        id: 'therapist-1',
        nickname: 'Cô Linh',
        uniqueCode: '@co-linh-2m8q',
        identityConfirmedAt: '2026-01-01T00:00:00Z',
      },
    ]);
    const response = await request(app())
      .post('/account/identity')
      .send({ nickname: 'Cô Linh', uniqueCode: 'co-linh-2m8q' });
    expect(response.status).toBe(200);
    expect(update).not.toHaveBeenCalled();
    expect(response.body.identity.identityConfirmedAt).toBe('2026-01-01T00:00:00Z');
  });

  it.each(['@@co-linh', 'ab', 'has space', 'ắbc', 'a'.repeat(33)])(
    'rejects malformed handle %s before accessing the database',
    async (uniqueCode) => {
      const response = await request(app()).post('/account/identity').send({
        nickname: 'Cô Linh',
        uniqueCode,
      });
      expect(response.status).toBe(422);
      expect(select).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    },
  );
});
