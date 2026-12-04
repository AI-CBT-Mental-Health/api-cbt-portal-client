/**
 * GET /api/v1/curricula/cbt-reference — endpoint tra catalog nguồn CBT.
 *
 * ## Vì sao cần test này
 *
 * Route phải nằm TRƯỚC `/:id` trong router, nếu không `GET /curricula/cbt-reference`
 * sẽ bị router `/:id` bắt mất và trả 404 (id = "cbt-reference").
 *
 * Endpoint phải public-read (bác sĩ đọc để soạn chương trình) — không yêu cầu
 * enrollment, không trả nội dung bệnh nhân.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

import { signAccessToken } from '../../src/modules/auth/domain/token.js';
import { buildApp, closeDatabase, ensureDatabase, PREFIX } from './harness.js';

describe('GET /curricula/cbt-reference', () => {
  let app: ReturnType<typeof buildApp>;
  let dbOk = false;

  // Catalog la du lieu tham chieu dung chung cho moi vai tro lam sang.
  const auth = () =>
    `Bearer ${signAccessToken({
      sub: 'cbt-reference-test-user',
      role: 'therapist',
      email: 'cbt-reference@test.local',
      fullName: 'CBT Reference Test',
    })}`;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    app = buildApp();
  });

  afterAll(async () => {
    if (dbOk) await closeDatabase();
  });

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  it('trả 200 với shape {version, sources, modules, programs, worksheets}', async () => {
    if (!dbOk) return;
    const res = await request(app)
      .get(`${PREFIX}/curricula/cbt-reference`)
      .set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('version');
    expect(res.body).toHaveProperty('sources');
    expect(res.body).toHaveProperty('modules');
    expect(res.body).toHaveProperty('programs');
    expect(res.body).toHaveProperty('worksheets');
    expect(Array.isArray(res.body.sources)).toBe(true);
    expect(Array.isArray(res.body.modules)).toBe(true);
    expect(Array.isArray(res.body.programs)).toBe(true);
    expect(Array.isArray(res.body.worksheets)).toBe(true);
  });

  it('KHÔNG bị route /:id bắt mất (404 với id cbt-reference)', async () => {
    if (!dbOk) return;
    const res = await request(app)
      .get(`${PREFIX}/curricula/cbt-reference`)
      .set('Authorization', auth());
    expect(res.status).not.toBe(404);
    expect(res.body.error).toBeUndefined();
  });

  it('catalog có 2 nguồn + 2 program 8 buổi', async () => {
    if (!dbOk) return;
    const res = await request(app)
      .get(`${PREFIX}/curricula/cbt-reference`)
      .set('Authorization', auth());
    expect(res.body.sources).toHaveLength(2);
    expect(res.body.programs).toHaveLength(2);
    for (const program of res.body.programs) {
      expect(program.sessionCount).toBe(8);
      expect(program.sessions).toHaveLength(8);
    }
  });

  it('mỗi module/worksheet có printedPage + pdfPage', async () => {
    if (!dbOk) return;
    const res = await request(app)
      .get(`${PREFIX}/curricula/cbt-reference`)
      .set('Authorization', auth());
    for (const module of res.body.modules) {
      expect(module.printedPage).toBeGreaterThan(0);
      expect(module.pdfPage).toBeGreaterThan(0);
    }
    for (const worksheet of res.body.worksheets) {
      expect(worksheet.printedPage).toBeGreaterThan(0);
      expect(worksheet.pdfPage).toBeGreaterThan(0);
    }
  });

  it('trả 401 khi chưa đăng nhập', async () => {
    if (!dbOk) return;
    const res = await request(app).get(`${PREFIX}/curricula/cbt-reference`);
    expect(res.status).toBe(401);
  });
});
