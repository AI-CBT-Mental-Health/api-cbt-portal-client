/**
 * HTTP integration test for `/handout-catalog` against the real MSSQL DB.
 *
 * Uses the shared harness (`createApp` + Drizzle client) and signs a real
 * access token (`signAccessToken`) so `requireAuth` / `roleGuard` run for
 * real. Uses the CSRF double-submit flow (access cookie + `x-csrf-token`)
 * exactly like `coursesMarketing.test.ts`, so the guard runs for real too.
 *
 * Covers: create → list → detail → update → soft delete over HTTP, ownership
 * privacy between counselors, global protection for counselors, and the
 * envelope round-trip (fields + layout) through the `ntext` column.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { like } from 'drizzle-orm';

import { buildApp, closeDatabase, ensureDatabase, PREFIX } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { handoutDefinitions } from '../../src/database/drizzle/schema.js';
import { signAccessToken } from '../../src/modules/auth/domain/token.js';
import { ACCESS_COOKIE } from '../../src/modules/auth/presentation/cookieAuth.js';
import type { Role } from '../../src/config/constants.js';

const OWNER = 'u-hc-owner';
const OTHER = 'u-hc-other';
const ADMIN = 'u-hc-admin';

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

function tokenFor(id: string, role: Role): string {
  return signAccessToken({ sub: id, email: `${id}@test.local`, role, fullName: id });
}

/**
 * Agent gắn access cookie + CSRF double-submit cho mọi request đổi state.
 *
 * CSRF token gắn với access cookie làm session identifier, nên phải set
 * cookie trước rồi mới gọi `/auth/csrf` để lấy token.
 */
async function as(app: ReturnType<typeof buildApp>, id: string, role: Role) {
  const agent = request.agent(app);
  agent.set('Cookie', `${ACCESS_COOKIE}=${tokenFor(id, role)}`);
  const csrf = await agent.get('/api/v1/auth/csrf');
  if (csrf.body.csrfToken) agent.set('x-csrf-token', csrf.body.csrfToken as string);
  return {
    get: (path: string) => agent.get(`${PREFIX}${path}`),
    post: (path: string, body?: object) => agent.post(`${PREFIX}${path}`).send(body),
    put: (path: string, body?: object) => agent.put(`${PREFIX}${path}`).send(body),
    delete: (path: string) => agent.delete(`${PREFIX}${path}`),
  };
}

describe('handout-catalog HTTP integration', () => {
  let app: ReturnType<typeof buildApp>;
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    app = buildApp();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  async function cleanup(): Promise<void> {
    const db = await getDb();
    await db.delete(handoutDefinitions).where(like(handoutDefinitions.id, 'hd-%'));
  }

  beforeEach(async () => {
    if (dbOk) await cleanup();
  });

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  it('create → list → detail → update → soft delete over HTTP', async () => {
    if (!dbOk) return;
    const owner = await as(app, OWNER, 'therapist');

    const created = await owner.post('/handout-catalog', {
      title: 'Bản ghi suy nghĩ',
      fields: FIELDS,
      layout: MODERN_LAYOUT,
    });
    expect(created.status).toBe(201);
    const id = created.body.handout.id as string;
    expect(created.body.handout.scope).toBe('personal');
    expect(created.body.handout.layout).toEqual(MODERN_LAYOUT);

    const list = await owner.get('/handout-catalog');
    expect(list.status).toBe(200);
    expect(list.body.handouts.map((h: { id: string }) => h.id)).toContain(id);
    const listed = list.body.handouts.find((h: { id: string }) => h.id === id);
    expect(listed.layout).toEqual(MODERN_LAYOUT);
    expect(listed.fields).toEqual(FIELDS);

    expect((await owner.get(`/handout-catalog/${id}`)).body.handout.id).toBe(id);

    const updated = await owner.put(`/handout-catalog/${id}`, { title: 'Đã sửa' });
    expect(updated.status).toBe(200);
    expect(updated.body.handout.title).toBe('Đã sửa');
    expect(updated.body.handout.version).toBe(2);
    // Layout omitted from the patch → kept from the existing envelope.
    expect(updated.body.handout.layout).toEqual(MODERN_LAYOUT);

    expect((await owner.delete(`/handout-catalog/${id}`)).status).toBe(204);
    expect((await owner.get(`/handout-catalog/${id}`)).status).toBe(404);
    const remaining = await owner.get('/handout-catalog');
    expect(remaining.body.handouts.map((h: { id: string }) => h.id)).not.toContain(id);
  });

  it('hides another counselor personal handout (list + detail 403)', async () => {
    if (!dbOk) return;
    const created = await (await as(app, OWNER, 'therapist')).post('/handout-catalog', { title: 'Riêng' });
    const id = created.body.handout.id as string;

    const other = await as(app, OTHER, 'therapist');
    const list = await other.get('/handout-catalog');
    expect(list.body.handouts.map((h: { id: string }) => h.id)).not.toContain(id);
    expect((await other.get(`/handout-catalog/${id}`)).status).toBe(403);
  });

  it('protects global handouts from counselors but allows admins', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const now = new Date().toISOString();
    await db.insert(handoutDefinitions).values({
      id: 'hd-global-http',
      title: 'Global template',
      scope: 'global',
      createdById: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    const counselor = await as(app, OWNER, 'therapist');
    expect((await counselor.put('/handout-catalog/hd-global-http', { title: 'x' })).status).toBe(403);
    expect((await counselor.delete('/handout-catalog/hd-global-http')).status).toBe(403);

    // Global handout is visible to every counselor, but not editable by them.
    const list = await counselor.get('/handout-catalog');
    const globalRow = list.body.handouts.find((h: { id: string }) => h.id === 'hd-global-http');
    expect(globalRow.canEdit).toBe(false);

    const admin = await as(app, ADMIN, 'admin');
    const adminUpdated = await admin.put('/handout-catalog/hd-global-http', { title: 'Admin' });
    expect(adminUpdated.status).toBe(200);
    expect(adminUpdated.body.handout.canEdit).toBe(true);
    expect((await admin.delete('/handout-catalog/hd-global-http')).status).toBe(204);
  });

  it('round-trips the legacy FE layout through the ntext column', async () => {
    if (!dbOk) return;
    const legacyLayout = {
      type: 'table',
      columns: FIELDS.map((field) => ({ id: field.id, label: field.label })),
      rows: [{ id: 'row-1', label: 'Dòng 1' }],
    };
    const created = await (await as(app, OWNER, 'therapist')).post('/handout-catalog', {
      title: 'Legacy layout',
      fields: FIELDS,
      layout: legacyLayout,
    });
    expect(created.status).toBe(201);
    // Legacy rows are normalized: each row gets one null cell per column.
    expect(created.body.handout.layout.tables[0].rows[0].cells).toEqual([null, null]);

    const detail = await (await as(app, OWNER, 'therapist')).get(
      `/handout-catalog/${created.body.handout.id}`,
    );
    expect(detail.body.handout.layout.tables[0].columns).toEqual(legacyLayout.columns);
  });

  it('rejects a layout that references an unknown field (422) and writes nothing', async () => {
    if (!dbOk) return;
    const res = await (await as(app, OWNER, 'therapist')).post('/handout-catalog', {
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
    const db = await getDb();
    const rows = await db.select().from(handoutDefinitions).where(like(handoutDefinitions.id, 'hd-%'));
    expect(rows).toHaveLength(0);
  });

  it('denies clients and requires auth', async () => {
    if (!dbOk) return;
    expect((await (await as(app, 'u-client', 'client')).get('/handout-catalog')).status).toBe(403);
    expect((await request(app).get(`${PREFIX}/handout-catalog`)).status).toBe(401);
  });
});



