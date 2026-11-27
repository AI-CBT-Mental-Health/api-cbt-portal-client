import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
const invalidate = vi.hoisted(() => vi.fn().mockResolvedValue(0));
vi.mock('../../../src/core/cache/index.js', () => ({ cacheInvalidate: invalidate }));
import { invalidateReportsAfterWrite } from '../../../src/core/cache/writeCacheInvalidation.js';
describe('report invalidation after committed writes', () => {
  it('invalidates after successful writes but not reads or rejected writes', async () => {
    const app = express().use(invalidateReportsAfterWrite);
    app.post('/mood', (_req, res) => res.sendStatus(201));
    app.post('/rejected', (_req, res) => res.sendStatus(403));
    app.get('/read', (_req, res) => res.sendStatus(200));
    await request(app).post('/mood');
    expect(invalidate).toHaveBeenCalledWith('v1:reports:*');
    invalidate.mockClear();
    await request(app).post('/rejected');
    await request(app).get('/read');
    expect(invalidate).not.toHaveBeenCalled();
  });
});
