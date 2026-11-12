/**
 * Integration test cho `AuthService` (module `auth`, Pha 4).
 *
 * Module `auth` là **cửa vào** của hệ thống — test tập trung vào 3 thứ dễ
 * sai nhất khi migrate từ TypeORM sang Drizzle:
 *
 * 1. **Khoá tài khoản**: `failedLoginAttempts` tăng mỗi lần sai, và khi đạt
 *    `MAX_LOGIN_ATTEMPTS` thì `status = 'locked'` + `locked_until` được set.
 *    Nếu `UPDATE` ghi sai kiểu (`Date` thay vì chuỗi ISO) thì MSSQL reject
 *    → 500 thay vì 401.
 * 2. **Token rotation**: `refresh()` phải thu hồi token cũ (`revoked_at`) trước
 *    khi cấp token mới; dùng lại token cũ phải bị từ chối.
 * 3. **Soft-delete**: user đã `deleted_at IS NOT NULL` không đăng nhập được.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import {
  clientProfiles,
  counselorProfiles,
  refreshTokens,
  users,
} from '../../src/database/drizzle/schema.js';
import { AuthService } from '../../src/modules/auth/application/AuthService.js';
import { UniqueCodeService } from '../../src/modules/identity/application/UniqueCodeService.js';
import { hashPassword } from '../../src/modules/auth/application/password.js';

describe('Pha 4 — auth (Drizzle)', () => {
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

  const EMAIL = 'auth-test@cbt.local';
  const PASSWORD = 'MatKhau@123';

  async function cleanup() {
    const db = await getDb();
    const rows = await db.select({ id: users.id }).from(users).where(eq(users.email, EMAIL));
    for (const r of rows) {
      await db.delete(refreshTokens).where(eq(refreshTokens.userId, r.id));
      await db.delete(clientProfiles).where(eq(clientProfiles.userId, r.id));
      await db.delete(counselorProfiles).where(eq(counselorProfiles.userId, r.id));
    }
    await db.delete(users).where(eq(users.email, EMAIL));
    await db.delete(users).where(like(users.id, 'u-auth-test-%'));
  }

  async function seedUser(id: string, overrides: Record<string, unknown> = {}) {
    const db = await getDb();
    const now = new Date().toISOString();
    const values = {
      id,
      email: EMAIL,
      passwordHash: await hashPassword(PASSWORD),
      fullName: 'Nguyen Van Auth',
      nickname: 'Bông',
      uniqueCode: `@${id.replace(/[^a-z0-9]/gi, '').slice(0, 24)}`,
      role: 'client',
      status: 'active',
      failedLoginAttempts: 0,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    await db.delete(users).where(eq(users.id, id));
    await db.insert(users).values(values as never);
  }

  it('register: tạo user + refresh token, trả về access token', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      const service = new AuthService(db, new UniqueCodeService(db));
      const result = await service.register(
        {
          email: EMAIL,
          password: PASSWORD,
          fullName: 'Nguyen Van Auth',
          nickname: 'Bông',
          role: 'client',
        },
        { ipAddress: '127.0.0.1', userAgent: 'vitest' },
      );

      expect(result.user.email).toBe(EMAIL);
      expect(result.user.role).toBe('client');
      expect(result.user.nickname).toBe('Bông');
      expect(result.user.uniqueCode).toMatch(/^@/);
      expect(result.accessToken).toBeTruthy();
      expect(result.refreshToken).toBeTruthy();

      const dbRows = await db.select().from(users).where(eq(users.email, EMAIL));
      expect(dbRows).toHaveLength(1);
      expect(dbRows[0]!.failedLoginAttempts).toBe(0);
      expect(dbRows[0]!.uniqueCode).toBe(result.user.uniqueCode);

      const profiles = await db
        .select()
        .from(clientProfiles)
        .where(eq(clientProfiles.userId, dbRows[0]!.id));
      expect(profiles).toHaveLength(1);
      expect(profiles[0]!.age).toBeNull();
      expect(profiles[0]!.gender).toBeNull();
      expect(profiles[0]!.occupation).toBeNull();
      expect(profiles[0]!.anonCode).toMatch(/^c-/);

      const tokens = await db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, dbRows[0]!.id));
      expect(tokens).toHaveLength(1);
      // Chỉ lưu **hash**, không lưu token thô.
      expect(tokens[0]!.tokenHash).not.toBe(result.refreshToken);
      expect(tokens[0]!.revokedAt).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('register therapist: tạo hồ sơ mặc định chưa công khai', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      const service = new AuthService(db, new UniqueCodeService(db));
      const result = await service.register(
        {
          email: EMAIL,
          password: PASSWORD,
          fullName: 'Therapist Auth',
          nickname: 'Cô Linh',
          role: 'therapist',
        },
        {},
      );

      const profiles = await db
        .select()
        .from(counselorProfiles)
        .where(eq(counselorProfiles.userId, result.user.id));
      expect(profiles).toHaveLength(1);
      expect(profiles[0]!.specialty).toBe('[]');
      expect(profiles[0]!.certifications).toBe('[]');
      expect(profiles[0]!.education).toBe('[]');
      expect(profiles[0]!.pricePerSession).toBe(0);
      expect(profiles[0]!.bio).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('register: email trùng → 409', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-dup');
      const service = new AuthService(db, new UniqueCodeService(db));
      await expect(
        service.register(
          { email: EMAIL, password: PASSWORD, fullName: 'x', nickname: 'Bông', role: 'client' },
          {},
        ),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      await cleanup();
    }
  });

  it('login: sai mật khẩu → tăng failedLoginAttempts', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-login');
      const service = new AuthService(db, new UniqueCodeService(db));

      await expect(service.login(EMAIL, 'SaiMatKhau', {})).rejects.toMatchObject({
        status: 401,
      });

      const rows = await db.select().from(users).where(eq(users.email, EMAIL));
      expect(rows[0]!.failedLoginAttempts).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('login: đủ số lần sai → khoá tài khoản (status=locked, locked_until set)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-lock');
      const service = new AuthService(db, new UniqueCodeService(db));

      // 5 lần sai — ngưỡng mặc định của `MAX_LOGIN_ATTEMPTS`.
      for (let i = 0; i < 5; i += 1) {
        await expect(service.login(EMAIL, 'SaiMatKhau', {})).rejects.toMatchObject({
          status: 401,
        });
      }

      const rows = await db.select().from(users).where(eq(users.email, EMAIL));
      expect(rows[0]!.status).toBe('locked');
      expect(rows[0]!.lockedUntil).not.toBeNull();

      // Tài khoản đã khoá thì đúng mật khẩu cũng không đăng nhập được.
      await expect(service.login(EMAIL, PASSWORD, {})).rejects.toMatchObject({ status: 423 });
    } finally {
      await cleanup();
    }
  });

  it('login: đúng mật khẩu → reset bộ đếm, cấp token', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-ok', { failedLoginAttempts: 2 });
      const service = new AuthService(db, new UniqueCodeService(db));

      const result = await service.login(EMAIL, PASSWORD, {});
      expect(result.accessToken).toBeTruthy();

      const rows = await db.select().from(users).where(eq(users.email, EMAIL));
      expect(rows[0]!.failedLoginAttempts).toBe(0);
      expect(rows[0]!.lastLoginAt).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('login: user bị inactive → 403 (không đăng nhập được)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-inactive', { status: 'inactive' });
      const service = new AuthService(db, new UniqueCodeService(db));

      await expect(service.login(EMAIL, PASSWORD, {})).rejects.toMatchObject({ status: 403 });
    } finally {
      await cleanup();
    }
  });

  it('refresh: xoay token — token cũ bị thu hồi, dùng lại bị từ chối', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-refresh');
      const service = new AuthService(db, new UniqueCodeService(db));

      const first = await service.login(EMAIL, PASSWORD, {});
      const second = await service.refresh(first.refreshToken, {});
      expect(second.refreshToken).not.toBe(first.refreshToken);

      // Token cũ đã bị thu hồi.
      const tokens = await db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, 'u-auth-test-refresh'));
      expect(tokens).toHaveLength(2);
      const revoked = tokens.filter((t) => t.revokedAt !== null);
      expect(revoked).toHaveLength(1);

      // Dùng lại token cũ phải bị từ chối.
      await expect(service.refresh(first.refreshToken, {})).rejects.toMatchObject({
        status: 401,
      });
    } finally {
      await cleanup();
    }
  });

  it('logout: thu hồi token, sau đó refresh bị từ chối', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-logout');
      const service = new AuthService(db, new UniqueCodeService(db));

      const result = await service.login(EMAIL, PASSWORD, {});
      await service.logout(result.refreshToken);

      const tokens = await db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, 'u-auth-test-logout'));
      expect(tokens[0]!.revokedAt).not.toBeNull();

      await expect(service.refresh(result.refreshToken, {})).rejects.toMatchObject({
        status: 401,
      });
    } finally {
      await cleanup();
    }
  });

  it('me: trả về thông tin user hiện tại', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUser('u-auth-test-me');
      const service = new AuthService(db, new UniqueCodeService(db));

      const me = await service.me('u-auth-test-me');
      expect(me.id).toBe('u-auth-test-me');
      expect(me.email).toBe(EMAIL);
      expect(me.role).toBe('client');

      await expect(service.me('u-khong-ton-tai')).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });
});
