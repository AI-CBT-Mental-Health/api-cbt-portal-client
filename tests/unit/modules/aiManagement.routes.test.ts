import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAiRouter } from '../../../src/modules/ai/presentation/ai.routes.js';

const mocks = vi.hoisted(() => ({ role: 'admin', createTopup: vi.fn(), getTopup: vi.fn(), getSubscriptions: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), getKeys: vi.fn(), getBalance: vi.fn(), getModels: vi.fn(), getUsage: vi.fn(), getTransactions: vi.fn() }));
vi.mock('../../../src/modules/ai/infrastructure/vilaoManagementClient.js', () => ({ vilaoManagementClient: mocks }));
vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  roleGuard: (...roles: string[]) => (_req: Request, res: Response, next: NextFunction) => roles.includes(mocks.role) ? next() : res.sendStatus(403),
}));
const app = express();
app.use(express.json());
app.use('/ai', createAiRouter());
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => res.status(400).json({ error: err.message }));
beforeEach(() => { vi.clearAllMocks(); mocks.role = 'admin'; });

describe('AI management routes', () => {
  it.each(['client', 'therapist'])('denies %s access to every management endpoint', async (role) => {
    mocks.role = role;
    for (const path of ['balance', 'models', 'keys', 'usage', 'transactions', 'topup/deposit-1', 'keys/key-1/subscriptions']) {
      expect((await request(app).get(`/ai/management/${path}`)).status).toBe(403);
    }
    expect((await request(app).post('/ai/management/keys/key-1/subscriptions').send({})).status).toBe(403);
    expect((await request(app).delete('/ai/management/keys/key-1/subscriptions/sub-1')).status).toBe(403);
    expect(mocks.subscribe).not.toHaveBeenCalled();
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
  });
  it('fully redacts secret fields regardless of casing, nesting or value type', async () => {
    mocks.getKeys.mockResolvedValue([{
      id: 'key-1', name: 'My Key', token_prefix: 'pat-prefix...',
      raw_token: 'pat-secret', accessToken: 'short', API_KEY: ['secret'],
      credentials: { authorization: 'Bearer short', password: 'short', client_secret: 'short' },
      nested: [{ unexpected: 'Bearer sk-hidden-value', note: 'pat-hidden-value' }],
    }]);
    const result = await request(app).get('/ai/management/keys');
    expect(result.body).toEqual([{
      id: 'key-1', name: 'My Key', token_prefix: '[redacted]',
      raw_token: '[redacted]', accessToken: '[redacted]', API_KEY: '[redacted]',
      credentials: { authorization: '[redacted]', password: '[redacted]', client_secret: '[redacted]' },
      nested: [{ unexpected: 'Bearer [redacted]', note: '[redacted]' }],
    }]);
  });
  it.each([
    ['balance', 'getBalance'], ['models', 'getModels'], ['usage', 'getUsage'],
    ['transactions', 'getTransactions'], ['topup/deposit-1', 'getTopup'],
    ['keys/key-1/subscriptions', 'getSubscriptions'],
  ] as const)('sanitizes secrets in %s responses', async (path, method) => {
    mocks[method].mockResolvedValue({ data: [{ raw_token: 'pat-test-secret' }], total_count: 1, next_page_token: 'cursor', total_tokens: 42 });
    const result = await request(app).get(`/ai/management/${path}`);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ data: [{ raw_token: '[redacted]' }], total_count: 1, next_page_token: 'cursor', total_tokens: 42 });
  });
  it('sanitizes deposit creation responses', async () => {
    mocks.createTopup.mockResolvedValue({ transaction_id: 'deposit-1', raw_token: 'pat-secret' });
    const result = await request(app).post('/ai/management/topup').send({ amount: 100000 });
    expect(result.body).toEqual({ transaction_id: 'deposit-1', raw_token: '[redacted]' });
  });

  it.each(['admin', 'supervisor'])('allows %s to create a deposit request', async (role) => {
    mocks.role = role;
    mocks.createTopup.mockResolvedValue({ transaction_id: 'deposit-1' });
    const result = await request(app).post('/ai/management/topup').send({ amount: 100000 });
    expect(result.status).toBe(201);
    expect(mocks.createTopup).toHaveBeenCalledWith(100000);
  });
  it.each([9999, 100000001, 10000.5])('rejects invalid deposit %s', async (amount) => {
    expect((await request(app).post('/ai/management/topup').send({ amount })).status).toBe(400);
    expect(mocks.createTopup).not.toHaveBeenCalled();
  });
  it.each(['client', 'therapist'])('denies %s management access', async (role) => {
    mocks.role = role;
    expect((await request(app).post('/ai/management/topup').send({ amount: 100000 })).status).toBe(403);
    expect((await request(app).get('/ai/management/keys/key-1/subscriptions')).status).toBe(403);
  });
  it('subscribes a model with validated fields', async () => {
    const body = { provider_id: 'provider-1', model_id: 'model-1', alias: 'my-model' };
    expect((await request(app).post('/ai/management/keys/key-1/subscriptions').send(body)).status).toBe(200);
    expect(mocks.subscribe).toHaveBeenCalledWith('key-1', body);
  });
  it('redacts nested key values from management responses', async () => {
    mocks.getKeys.mockResolvedValue([{ id: 'key-1', key: 'sk-sensitive-value', raw_key: 'sk-sensitive-value', nested: { apiKey: 'sk-sensitive-value' } }]);
    const result = await request(app).get('/ai/management/keys');
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.body)).not.toContain('sk-sensitive-value');
    expect(result.body[0].id).toBe('key-1');
  });
});
