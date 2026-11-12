/**
 * Integration test: phạm vi dữ liệu của therapist.
 *
 * Therapist chỉ được thấy bệnh nhân (và bài tập của bệnh nhân) đã được giám
 * sát viên phân công cho mình. Bệnh nhân chưa gán ai hoặc gán cho therapist
 * khác KHÔNG được xuất hiện — đây là rule bảo mật/lâm sàng, không phải UI.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { clientProfiles, exercises } from '../../src/database/drizzle/schema.js';
import { ClientsService } from '../../src/modules/clients/application/ClientsService.js';
import { ExerciseService } from '../../src/modules/exercises/application/ExerciseService.js';

describe('Therapist scope — clients & exercises', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  const THERAPIST = 'u-scope-therapist';
  const OTHER_THERAPIST = 'u-scope-therapist-2';
  const MINE = 'u-scope-client-mine';
  const UNASSIGNED = 'u-scope-client-free';
  const OTHERS = 'u-scope-client-other';
  const USER_IDS = [THERAPIST, OTHER_THERAPIST, MINE, UNASSIGNED, OTHERS];

  async function cleanup() {
    const db = await getDb();
    const list = USER_IDS.map((id) => `'${id}'`).join(',');
    await db.execute(`DELETE FROM exercises WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM client_profiles WHERE user_id IN (${list})`);
    await db.execute(`DELETE FROM users WHERE id IN (${list})`);
  }

  async function seedUser(id: string, role: string, fullName: string) {
    const db = await getDb();
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${id}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${id}', GETDATE(), GETDATE(), '${id}@test.local', 'x', N'${fullName}', 'Test 1', CONCAT('@', REPLACE('${id}', '-', '')), '${role}')`,
    );
  }

  async function seedFixtures() {
    const db = await getDb();
    const now = new Date().toISOString();

    await seedUser(THERAPIST, 'therapist', 'Scope Therapist');
    await seedUser(OTHER_THERAPIST, 'therapist', 'Scope Therapist Hai');
    await seedUser(MINE, 'client', 'Scope Client Mine');
    await seedUser(UNASSIGNED, 'client', 'Scope Client Free');
    await seedUser(OTHERS, 'client', 'Scope Client Other');

    const profile = (id: string, userId: string, counselor: string | null) => ({
      id,
      userId,
      anonCode: `ANON-${id}`,
      status: 'active',
      totalSessions: 0,
      assignedCounselorId: counselor,
      createdAt: now,
      updatedAt: now,
    });
    await db
      .insert(clientProfiles)
      .values([
        profile('cp-scope-mine', MINE, THERAPIST),
        profile('cp-scope-free', UNASSIGNED, null),
        profile('cp-scope-other', OTHERS, OTHER_THERAPIST),
      ]);

    const ex = (id: string, clientId: string, status: string) => ({
      id,
      clientId,
      title: `Bài ${id}`,
      status,
      createdAt: now,
      updatedAt: now,
    });
    await db
      .insert(exercises)
      .values([
        ex('ex-scope-mine-submitted', MINE, 'submitted'),
        ex('ex-scope-mine-graded', MINE, 'graded'),
        ex('ex-scope-mine-assigned', MINE, 'assigned'),
        ex('ex-scope-free', UNASSIGNED, 'submitted'),
        ex('ex-scope-other', OTHERS, 'submitted'),
      ]);
  }

  describe('ClientsService.listClients', () => {
    it('therapist chỉ thấy bệnh nhân được gán cho mình, không thấy bệnh nhân chưa gán', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanup();
      try {
        await seedFixtures();
        const service = new ClientsService(db);

        const page = await service.listClients({
          role: 'therapist',
          actorId: THERAPIST,
          limit: 500,
        });
        const ids = page.items.map((c) => c.id);

        expect(ids).toContain(MINE);
        expect(ids).not.toContain(UNASSIGNED);
        expect(ids).not.toContain(OTHERS);
      } finally {
        await cleanup();
      }
    });

    it('therapist hỏi unassigned=true thì không nhận được ai', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanup();
      try {
        await seedFixtures();
        const service = new ClientsService(db);

        const page = await service.listClients({
          role: 'therapist',
          actorId: THERAPIST,
          unassigned: true,
          limit: 500,
        });
        expect(page.items.map((c) => c.id)).not.toContain(UNASSIGNED);
      } finally {
        await cleanup();
      }
    });

    it('supervisor vẫn thấy cả bệnh nhân chưa gán', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanup();
      try {
        await seedFixtures();
        const service = new ClientsService(db);

        const page = await service.listClients({
          role: 'supervisor',
          actorId: 'any-supervisor',
          unassigned: true,
          limit: 500,
        });
        expect(page.items.map((c) => c.id)).toContain(UNASSIGNED);
      } finally {
        await cleanup();
      }
    });
  });

  describe('ExerciseService.list với counselorScopeId', () => {
    it('chỉ trả bài của bệnh nhân đang được gán cho therapist', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanup();
      try {
        await seedFixtures();
        const service = new ExerciseService(db);

        const rows = await service.list({ counselorScopeId: THERAPIST, limit: 200 });
        const ids = rows.map((r) => r.id);

        expect(ids).toContain('ex-scope-mine-submitted');
        expect(ids).not.toContain('ex-scope-free');
        expect(ids).not.toContain('ex-scope-other');
      } finally {
        await cleanup();
      }
    });

    it('trả mảng rỗng khi therapist chưa có bệnh nhân nào', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanup();
      try {
        await seedFixtures();
        const service = new ExerciseService(db);

        const rows = await service.list({ counselorScopeId: 'u-scope-nobody', limit: 200 });
        expect(rows).toEqual([]);
      } finally {
        await cleanup();
      }
    });

    it('lọc theo nhiều status và kèm clientName', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanup();
      try {
        await seedFixtures();
        const service = new ExerciseService(db);

        const rows = await service.list({
          counselorScopeId: THERAPIST,
          status: ['submitted', 'graded'],
          limit: 200,
        });
        const ids = rows.map((r) => r.id).sort();

        expect(ids).toEqual(['ex-scope-mine-graded', 'ex-scope-mine-submitted']);
        // `clientName` là tên hiển thị dựng sẵn: `Biệt danh (@mã định danh)` —
        // không phải tên pháp lý.
        expect(rows.every((r) => r.clientName?.startsWith('Test 1 (@'))).toBe(true);
      } finally {
        await cleanup();
      }
    });

    it('clientId ngoài phạm vi của therapist vẫn không lọt ra', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanup();
      try {
        await seedFixtures();
        const service = new ExerciseService(db);

        const rows = await service.list({
          counselorScopeId: THERAPIST,
          clientId: OTHERS,
          limit: 200,
        });
        expect(rows).toEqual([]);
      } finally {
        await cleanup();
      }
    });
  });
});
