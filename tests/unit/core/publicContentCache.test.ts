import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
const mocks = vi.hoisted(() => ({ read: vi.fn(), list: vi.fn() }));
vi.mock('../../../src/core/cache/index.js', () => ({ cachedRead: mocks.read }));
vi.mock('../../../src/modules/content/application/ContentService.js', () => ({
  ContentService: class {
    list = mocks.list;
  },
}));
import { createContentRouter } from '../../../src/modules/content/presentation/content.routes.js';
import type { Db } from '../../../src/database/db.js';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue({ faqs: [{ id: 'f1', question: 'FAQ' }] });
  mocks.read.mockImplementation(async (_key: string, loader: () => Promise<unknown>) => ({
    data: await loader(),
    hit: false,
  }));
});
describe('public content cache', () => {
  it('caches public FAQ with a versioned namespace and bounded TTL', async () => {
    const app = express().use(createContentRouter({} as Db));
    const response = await request(app).get('/faq');
    expect(response.status).toBe(200);
    expect(response.body.faqs[0].id).toBe('f1');
    expect(mocks.read).toHaveBeenCalledWith('v1:content:faq:list', expect.any(Function), 600);
  });
  it('returns a cache hit without querying SQL', async () => {
    mocks.read.mockResolvedValue({ data: { partners: [{ id: 'p1' }] }, hit: true });
    const response = await request(express().use(createContentRouter({} as Db))).get('/partners');
    expect(response.body.partners).toEqual([{ id: 'p1' }]);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it('caches testimonials only after removing identity and media', async () => {
    mocks.list.mockResolvedValue({
      testimonials: [
        {
          id: 't1',
          name: 'Nguyễn Văn An',
          avatar: 'private.jpg',
          imagePublicId: 'private',
          content: 'Cảm nhận',
        },
      ],
    });
    const response = await request(express().use(createContentRouter({} as Db))).get(
      '/testimonials',
    );
    expect(response.body.testimonials[0].avatar).toBeNull();
    expect(response.body.testimonials[0].imagePublicId).toBeNull();
    expect(mocks.read).toHaveBeenCalledWith(
      'v1:content:testimonials:masked',
      expect.any(Function),
      600,
    );
    const loaded = await mocks.read.mock.calls[0]?.[1]();
    expect(JSON.stringify(loaded)).not.toContain('private.jpg');
    expect(JSON.stringify(loaded)).not.toContain('Nguyễn Văn An');
  });
  it('caches mapped how-it-works steps', async () => {
    mocks.list.mockResolvedValue({ steps: [{ id: 's1', position: 0, title: 'Bắt đầu' }] });
    const response = await request(express().use(createContentRouter({} as Db))).get(
      '/how-it-works',
    );
    expect(response.body.steps[0].step).toBe(1);
    expect(mocks.read).toHaveBeenCalledWith(
      'v1:content:how_it_works:list',
      expect.any(Function),
      600,
    );
  });
  it('keeps crisis contacts outside delayed caches', async () => {
    mocks.list.mockResolvedValue({ hotlines: [] });
    await request(express().use(createContentRouter({} as Db))).get('/crisis-resources');
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
