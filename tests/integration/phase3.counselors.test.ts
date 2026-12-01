/**
 * Integration test cho `CounselorsService` (module `counselors`, Pha 3).
 *
 * Module `counselors` phục vụ **trang marketing** (`GET /counselors` cho
 * visitor) lẫn **màn hình matching** (`GET /counselors/match/ranked`). Vì vậy
 * test tập trung vào 3 thứ dễ sai nhất khi migrate:
 *
 * 1. **JSON của hồ sơ**: `specialty`/`languages`/`education`/... là cột
 *    `ntext` chứa JSON. TypeORM (`simple-json`) tự serialize/deserialize —
 *    Drizzle thì phải làm tay. Nếu quên parse, FE nhận chuỗi thay vì array.
 * 2. **Soft-delete**: `GET /counselors` phải **không** trả về hồ sơ đã
 *    `deleted_at IS NOT NULL` (TypeORM tự thêm điều kiện này).
 * 3. **Ghi 2 bảng trong 1 transaction**: `fullName`/`email` nằm ở `users`,
 *    phần còn lại ở `counselor_profiles`.
 *
 * ## Dọn dẹp
 *
 * Xoá theo `LIKE 'cp-test-%'` **và** theo `user_id` thuộc user test — vì
 * `updateProfile`/`softDelete` sinh id không có prefix test.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like, or } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { connectionRequests, counselorProfiles } from '../../src/database/drizzle/schema.js';
import { CounselorsService } from '../../src/modules/counselors/application/CounselorsService.js';

describe('Pha 3 — counselors (Drizzle)', () => {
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

  const COUNSELOR_USER = 'u-cp-test-counselor';
  const OTHER_USER = 'u-cp-test-other';
  const CLIENT_USER = 'u-cp-test-client';

  async function cleanup() {
    const db = await getDb();
    await db
      .delete(connectionRequests)
      .where(
        or(
          eq(connectionRequests.clientId, CLIENT_USER),
          eq(connectionRequests.counselorId, COUNSELOR_USER),
        ),
      );
    await db
      .delete(counselorProfiles)
      .where(
        or(
          like(counselorProfiles.id, 'cp-test-%'),
          eq(counselorProfiles.userId, COUNSELOR_USER),
          eq(counselorProfiles.userId, OTHER_USER),
        ),
      );
    await db.execute(
      `DELETE FROM users WHERE id IN ('${COUNSELOR_USER}', '${OTHER_USER}', '${CLIENT_USER}')`,
    );
  }

  async function seedUser(id: string, role: string, fullName: string) {
    const db = await getDb();
    // `N'...'` — literal Unicode. Không có prefix N thì MSSQL ép theo collation
    // mặc định (Latin1) và làm hỏng dấu tiếng Việt.
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${id}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${id}', GETDATE(), GETDATE(), '${id}@test.local', 'x', N'${fullName}', 'Test 1', CONCAT('@', REPLACE('${id}', '-', '')), '${role}')`,
    );
  }

  async function seedProfile(id: string, userId: string, overrides: Record<string, unknown> = {}) {
    const db = await getDb();
    const now = new Date().toISOString();
    const values = {
      id,
      userId,
      title: 'Chuyên gia CBT',
      specialty: JSON.stringify(['depression', 'anxiety']),
      languages: JSON.stringify(['vi', 'en']),
      certifications: JSON.stringify(['CBT-I']),
      education: JSON.stringify([{ year: 2015, degree: 'BS', institution: 'ĐH' }]),
      populationSuitability: JSON.stringify(['adults']),
      treatmentModalities: JSON.stringify(['cbt']),
      sessionFormats: JSON.stringify(['video']),
      rating: 4.5,
      experienceYears: 7,
      location: 'Quận 1, TP.HCM',
      responseTime: 'Trong 24 giờ',
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    // MSSQL không có `ON CONFLICT DO UPDATE` → xoá rồi insert cho idempotent.
    await db.delete(counselorProfiles).where(eq(counselorProfiles.id, id));
    await db.insert(counselorProfiles).values(values as never);
  }

  async function seedFixtures() {
    await seedUser(COUNSELOR_USER, 'therapist', 'Phạm Hoàng Sơn');
    await seedUser(OTHER_USER, 'therapist', 'Nguyễn Thu Trang');
    await seedUser(CLIENT_USER, 'client', 'Lê Minh');
    await seedProfile('cp-test-1', COUNSELOR_USER);
    await seedProfile('cp-test-2', OTHER_USER, { deletedAt: new Date().toISOString() });
  }

  it('listProfiles: parse JSON của hồ sơ + join thông tin user', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      const list = await service.listProfiles();
      const found = list.find((c) => c.profileId === 'cp-test-1');
      expect(found).toBeDefined();

      // JSON đã parse thành array (không phải chuỗi JSON thô).
      expect(found!.specialty).toEqual(['depression', 'anxiety']);
      expect(found!.languages).toEqual(['vi', 'en']);
      expect(found!.certifications).toEqual(['CBT-I']);
      expect(found!.populationSuitability).toEqual(['adults']);
      expect(found!.treatmentModalities).toEqual(['cbt']);
      expect(found!.sessionFormats).toEqual(['video']);
      expect(found!.education).toEqual([{ year: 2015, degree: 'BS', institution: 'ĐH' }]);

      // Thông tin `users` được join.
      expect(found!.fullName).toBe('Phạm Hoàng Sơn');
      expect(found!.email).toBe(`${COUNSELOR_USER}@test.local`);
      // `id` = `userId` (khoá FE dùng trong URL), `profileId` = khoá DB.
      expect(found!.id).toBe(COUNSELOR_USER);
      expect(found!.userId).toBe(COUNSELOR_USER);
      expect(found!.experienceYears).toBe(7);
      expect(found!.rating).toBe(4.5);
    } finally {
      await cleanup();
    }
  });

  it('listProfilesPage: filters in SQL and returns stable pages with totals', async () => {
    expect(dbOk).toBe(true);
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      await seedProfile('cp-test-2', OTHER_USER);
      const service = new CounselorsService(db);
      const first = await service.listProfilesPage({ page: 1, limit: 1, search: 'Test 1' });
      const second = await service.listProfilesPage({ page: 2, limit: 1, search: 'Test 1' });
      expect(first.total).toBeGreaterThanOrEqual(2);
      expect(first.counselors).toHaveLength(1);
      expect(second.counselors).toHaveLength(1);
      expect(first.counselors[0]?.id).not.toBe(second.counselors[0]?.id);
      const filtered = await service.listProfilesPage({
        page: 1,
        limit: 1,
        search: 'Phạm Hoàng Sơn',
      });
      expect(filtered.total).toBe(1);
      expect(filtered.counselors[0]?.id).toBe(COUNSELOR_USER);
    } finally {
      await cleanup();
    }
  });

  it('listProfiles: bỏ hồ sơ đã soft-delete', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      const list = await service.listProfiles();
      const ids = list.map((c) => c.profileId);
      expect(ids).toContain('cp-test-1');
      expect(ids).not.toContain('cp-test-2');
    } finally {
      await cleanup();
    }
  });

  it('findByUserOrProfileId: tra được theo userId lẫn theo profileId', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      const byUser = await service.findByUserOrProfileId(COUNSELOR_USER);
      expect(byUser?.profileId).toBe('cp-test-1');

      const byProfile = await service.findByUserOrProfileId('cp-test-1');
      expect(byProfile?.userId).toBe(COUNSELOR_USER);

      const missing = await service.findByUserOrProfileId('khong-ton-tai');
      expect(missing).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it('updateProfile: ghi `users` + `counselor_profiles` trong 1 transaction', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      const result = await service.updateProfile({
        targetUserId: COUNSELOR_USER,
        userPatch: { fullName: 'Phạm Hoàng Sơn Mới', email: 'new@test.local' },
        profilePatch: {
          title: 'Trưởng lâm sàng',
          specialty: ['depression'],
          languages: ['vi'],
          certifications: ['CBT-I', 'MBCT'],
          education: [{ year: 2020, degree: 'MS', institution: 'ĐH Y' }],
          populationSuitability: ['adults', 'older_adults'],
          treatmentModalities: ['cbt', 'act'],
          sessionFormats: ['video', 'clinic'],
        },
      });
      expect(result.profileId).toBe('cp-test-1');
      expect(result.userId).toBe(COUNSELOR_USER);

      const updated = await service.findByUserOrProfileId(COUNSELOR_USER);
      expect(updated!.fullName).toBe('Phạm Hoàng Sơn Mới');
      expect(updated!.email).toBe('new@test.local');
      expect(updated!.title).toBe('Trưởng lâm sàng');
      // Cột `ntext` phải lưu **JSON hợp lệ**, không phải `"a,b"`.
      expect(updated!.specialty).toEqual(['depression']);
      expect(updated!.languages).toEqual(['vi']);
      expect(updated!.certifications).toEqual(['CBT-I', 'MBCT']);
      expect(updated!.populationSuitability).toEqual(['adults', 'older_adults']);
      expect(updated!.treatmentModalities).toEqual(['cbt', 'act']);
      expect(updated!.sessionFormats).toEqual(['video', 'clinic']);
      expect(updated!.education).toEqual([{ year: 2020, degree: 'MS', institution: 'ĐH Y' }]);
    } finally {
      await cleanup();
    }
  });

  it('updateProfile: không có field nào để cập nhật → 422', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      await expect(
        service.updateProfile({
          targetUserId: COUNSELOR_USER,
          profilePatch: {},
          userPatch: {},
        }),
      ).rejects.toMatchObject({ status: 422 });
    } finally {
      await cleanup();
    }
  });

  it('updateProfile: userId không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      await expect(
        service.updateProfile({
          targetUserId: 'u-khong-ton-tai-cp',
          profilePatch: { title: 'x' },
          userPatch: {},
        }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  it('listDeclinedCounselorIds: chỉ trả counselor client đã từ chối', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const now = new Date().toISOString();
      await db.insert(connectionRequests).values([
        {
          id: 'cr-test-declined',
          clientId: CLIENT_USER,
          counselorId: COUNSELOR_USER,
          status: 'declined',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'cr-test-pending',
          clientId: CLIENT_USER,
          counselorId: OTHER_USER,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const service = new CounselorsService(db);
      const declined = await service.listDeclinedCounselorIds(CLIENT_USER);
      expect(declined).toEqual([COUNSELOR_USER]);

      // Client khác không thấy counselor này.
      expect(await service.listDeclinedCounselorIds('u-khac')).toEqual([]);
    } finally {
      await cleanup();
    }
  });

  it('softDeleteByKey: set deleted_at, hồ sơ biến mất khỏi list', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      const result = await service.softDeleteByKey(COUNSELOR_USER);
      expect(result.profileId).toBe('cp-test-1');

      const list = await service.listProfiles();
      expect(list.map((c) => c.profileId)).not.toContain('cp-test-1');
      expect(await service.findByUserOrProfileId(COUNSELOR_USER)).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it('softDeleteByKey: hồ sơ không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new CounselorsService(db);

      await expect(service.softDeleteByKey('u-khong-ton-tai-cp')).rejects.toMatchObject({
        status: 404,
      });
    } finally {
      await cleanup();
    }
  });
});
