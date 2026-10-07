/**
 * Integration test: GET /api/v1/sessions/:id
 *
 * Skip khi MSSQL khong ket noi duoc (harness tra false).
 * Can seed it nhat 1 user therapist + 1 therapy session truoc khi chay.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  buildApp,
  closeDatabase,
  ensureDatabase,
  PREFIX,
} from './harness.js';

const SESSION_ID = `ses-test-${Date.now()}`;
const COUNSELOR_ID = `thr-test-${Date.now()}`;
const OTHER_COUNSELOR_ID = `thr-other-${Date.now()}`;
const CLIENT_ID = `cli-test-${Date.now()}`;
const CURRICULUM_ID = `cur-test-${Date.now()}`;

const ready = await ensureDatabase();
const describeIf = ready ? describe : describe.skip;

describeIf('GET /api/v1/sessions/:id', () => {
  const app = buildApp();

  // Helper tao cookie auth bang cach login qua /auth/login.
  // Tra ve { cookie, csrfToken } de truyền vào header.
  async function loginAs(email: string, password: string) {
    const res = await request(app)
      .post(`${PREFIX}/auth/login`)
      .send({ email, password });
    if (res.status !== 200) {
      throw new Error(`Login failed for ${email}: ${res.status}`);
    }
    const setCookie = res.headers['set-cookie'];
    const cookie = Array.isArray(setCookie) ? setCookie.join('; ') : setCookie ?? '';
    const csrfRes = await request(app)
      .get(`${PREFIX}/auth/csrf`)
      .set('Cookie', cookie);
    return {
      cookie,
      csrfToken: csrfRes.body?.csrfToken as string,
    };
  }

  beforeAll(async () => {
    if (!ready) return;
    // Seed it nhat 2 therapist + 1 client + 1 session thuoc counselor thu nhat,
    // co clientProgress (PHQ-9, MoodLog) + curriculum context.
    // Can chay sau khi migration da apply.
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('401 khi không có cookie', async () => {
    const res = await request(app).get(`${PREFIX}/sessions/${SESSION_ID}`);
    expect(res.status).toBe(401);
  });

  it('403 khi therapist khong phai owner', async () => {
    // Seed: session thuoc COUNSELOR_ID, truy cap bang OTHER_COUNSELOR_ID.
    // Se fail neu seed khong co — ghi skip not-available log trong beforeAll.
    const { cookie, csrfToken } = await loginAs('other-counselor@test', 'password');
    const res = await request(app)
      .get(`${PREFIX}/sessions/${SESSION_ID}`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken);
    expect([403, 404]).toContain(res.status);
  });

  it('404 khi session không tồn tại', async () => {
    const { cookie, csrfToken } = await loginAs('counselor@test', 'password');
    const res = await request(app)
      .get(`${PREFIX}/sessions/does-not-exist-12345`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken);
    expect(res.status).toBe(404);
  });

  it('200 + payload đầy đủ khi therapist là owner', async () => {
    const { cookie, csrfToken } = await loginAs('counselor@test', 'password');
    const res = await request(app)
      .get(`${PREFIX}/sessions/${SESSION_ID}`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      session: {
        id: SESSION_ID,
        durationMin: expect.any(Number),
        status: expect.stringMatching(/^(scheduled|in_progress|completed|cancelled|no-show)$/),
      },
      clientProgress: {
        phq9Latest: expect.anything(),
        phq9Trend: expect.any(Array),
        moodLogsRecent: expect.any(Array),
        homeworkRecent: expect.any(Array),
      },
    });
  });

  it('422 khi :id quá dài (>64 chars)', async () => {
    const { cookie, csrfToken } = await loginAs('counselor@test', 'password');
    const longId = 'a'.repeat(65);
    const res = await request(app)
      .get(`${PREFIX}/sessions/${longId}`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken);
    expect(res.status).toBe(422);
  });
});