/**
 * Integration test cho `AlertService` (module `alerts`, Pha 3).
 *
 * Module `alerts` là **hệ thống canh báo an toàn** — nên test ở đây tập trung
 * vào 2 thứ dễ sai nhất khi migrate:
 *
 * 1. **Triage có kiểm soát**: chỉ supervisor/admin được đóng alert, và đóng
 *    (`resolved`/`dismissed`) **bắt buộc** phải có `resolutionNotes` — thiếu
 *    thì `AppError.validation` → **422** (không phải 400). Đây là ranh giới
 *    trách nhiệm pháp lý, không phải chi tiết UI.
 * 2. **`resolvedAt` chỉ được set khi đóng**, không set khi `acknowledged`.
 *    Nếu set vội thì dashboard "thời gian xử lý" tính sai cho mọi alert.
 *
 * ## Cột cần map tay (entity ≠ DB)
 * - `Alert.assignedToId` → cột DB `assigned_to` (Drizzle: `assignedTo`).
 * - `triggeredAt`/`resolvedAt` → `datetime2({ mode: 'string' })` = chuỗi ISO.
 *
 * ## Dọn dẹp
 *
 * Xoá theo `LIKE 'al-test-%'` **và** theo `clientId`/`counselorId` thuộc user
 * test — vì `create()` sinh id `al-<ts>-<rand>` không có prefix test.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like, or } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { alerts } from '../../src/database/drizzle/schema.js';
import { AlertService } from '../../src/modules/alerts/application/AlertService.js';

describe('Pha 3 — alerts (Drizzle)', () => {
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

  const CLIENT = 'u-al-test-client';
  const COUNSELOR = 'u-al-test-counselor';
  const TRIAGER = 'u-al-test-triage';

  async function cleanup() {
    const db = await getDb();
    await db
      .delete(alerts)
      .where(
        or(
          like(alerts.id, 'al-test-%'),
          eq(alerts.clientId, CLIENT),
          eq(alerts.counselorId, COUNSELOR),
          eq(alerts.assignedTo, TRIAGER),
        ),
      );
    await db.execute(`DELETE FROM users WHERE id IN ('${CLIENT}', '${COUNSELOR}', '${TRIAGER}')`);
  }

  async function seedUser(id: string, role: string) {
    const db = await getDb();
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${id}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, role) ` +
        `VALUES ('${id}', GETDATE(), GETDATE(), '${id}@test.local', 'x', '${id}', '${role}')`,
    );
  }

  async function seedFixtures() {
    const db = await getDb();
    const now = new Date().toISOString();

    await seedUser(CLIENT, 'client');
    await seedUser(COUNSELOR, 'therapist');
    await seedUser(TRIAGER, 'supervisor');

    await db.insert(alerts).values([
      { id: 'al-test-pending', clientId: CLIENT, severity: 'high', title: 'Alert P1', status: 'pending', createdAt: now, updatedAt: now },
      { id: 'al-test-ack', clientId: CLIENT, severity: 'medium', title: 'Alert P2', status: 'acknowledged', createdAt: now, updatedAt: now },
      { id: 'al-test-no-client', clientId: null, severity: 'low', title: 'Alert chung', status: 'pending', createdAt: now, updatedAt: now },
    ]);
  }

  it('create: ghi đúng field, status=pending, có triggeredAt', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      const created = await service.create({
        clientId: CLIENT,
        counselorId: COUNSELOR,
        severity: 'high',
        type: 'suicidal_ideation',
        title: 'Nguy cơ tự sát',
        description: 'Bệnh nhân nhắc tới tự sát 3 lần',
      });

      expect(created.id).toMatch(/^al-/);
      expect(created.status).toBe('pending');
      expect(created.severity).toBe('high');
      expect(created.type).toBe('suicidal_ideation');
      expect(created.clientId).toBe(CLIENT);
      expect(created.counselorId).toBe(COUNSELOR);
      // `triggeredAt` mặc định = thời điểm tạo, phải có (không null).
      expect(created.triggeredAt).not.toBeNull();
      expect(created.resolvedAt).toBeNull();
      expect(created.resolutionNotes).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('create: clientId không tồn tại → 404 (không để lỗi FK thành 500)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      await expect(
        service.create({
          clientId: 'u-khong-ton-tai-123',
          counselorId: COUNSELOR,
          severity: 'low',
          type: 'crisis',
          title: 'Alert sai client',
        }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  it('list: lọc theo status/severity/clientId + giới hạn limit, bỏ row đã xoá', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      // Lọc status.
      const pending = await service.list({ status: 'pending', limit: 50 });
      const ids = pending.map((a) => a.id);
      expect(ids).toContain('al-test-pending');
      expect(ids).toContain('al-test-no-client');
      expect(ids).not.toContain('al-test-ack');

      // Lọc severity.
      const high = await service.list({ severity: 'high', limit: 50 });
      expect(high.map((a) => a.id)).toEqual(['al-test-pending']);

      // Lọc clientId.
      const forClient = await service.list({ clientId: CLIENT, limit: 50 });
      expect(forClient.map((a) => a.id).sort()).toEqual(['al-test-ack', 'al-test-pending']);

      // `limit` được áp dụng (MSSQL `.top()`).
      const limited = await service.list({ limit: 1 });
      expect(limited).toHaveLength(1);

      // Row đã soft-delete không lọt vào kết quả.
      await db
        .update(alerts)
        .set({ deletedAt: new Date().toISOString() })
        .where(eq(alerts.id, 'al-test-pending'));
      const afterDelete = await service.list({ clientId: CLIENT, limit: 50 });
      expect(afterDelete.map((a) => a.id)).not.toContain('al-test-pending');
    } finally {
      await cleanup();
    }
  });

  /**
   * Rule triage quan trọng nhất: đóng alert **bắt buộc** có ghi chú giải quyết.
   * Thiếu → `AppError.validation` = **422** (`ERROR_CODES.VALIDATION_ERROR`).
   */
  it('triage: đóng alert thiếu resolutionNotes → 422', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      await expect(
        service.triage('al-test-pending', { status: 'resolved' }),
      ).rejects.toMatchObject({ status: 422 });

      await expect(
        service.triage('al-test-pending', { status: 'dismissed' }),
      ).rejects.toMatchObject({ status: 422 });

      // `acknowledged` thì không cần ghi chú → hợp lệ.
      const acked = await service.triage('al-test-pending', { status: 'acknowledged' });
      expect(acked.status).toBe('acknowledged');
    } finally {
      await cleanup();
    }
  });

  /**
   * `resolvedAt` CHỈ set khi đóng alert.
   * Set vội ở `acknowledged` sẽ làm dashboard tính sai thời gian xử lý.
   */
  it('triage: resolvedAt chỉ set khi resolved/dismissed, không set khi acknowledged', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      // acknowledge → KHÔNG có resolvedAt.
      const acked = await service.triage('al-test-pending', { status: 'acknowledged' });
      expect(acked.status).toBe('acknowledged');
      expect(acked.resolvedAt).toBeNull();

      // resolve → CÓ resolvedAt.
      const resolved = await service.triage('al-test-pending', {
        status: 'resolved',
        resolutionNotes: 'Đã liên hệ bệnh nhân, an toàn.',
        assignedToId: TRIAGER,
      });
      expect(resolved.status).toBe('resolved');
      expect(resolved.resolvedAt).not.toBeNull();
      expect(resolved.resolutionNotes).toBe('Đã liên hệ bệnh nhân, an toàn.');
      expect(resolved.assignedToId).toBe(TRIAGER);
    } finally {
      await cleanup();
    }
  });

  it('triage: chỉ set field được patch, giữ nguyên field khác', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      const updated = await service.triage('al-test-pending', {
        status: 'acknowledged',
        assignedToId: TRIAGER,
      });

      expect(updated.assignedToId).toBe(TRIAGER);
      // Không có resolutionNotes trong patch → phải giữ nguyên null (không bị xoá/set rỗng).
      expect(updated.resolutionNotes).toBeNull();
      // Không đụng tới title/severity/clientId.
      expect(updated.title).toBe('Alert P1');
      expect(updated.severity).toBe('high');
      expect(updated.clientId).toBe(CLIENT);
    } finally {
      await cleanup();
    }
  });

  it('triage: alert không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      await expect(
        service.triage('al-khong-ton-tai', { status: 'acknowledged' }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  it('stats: đếm theo status và severity, giá trị là number', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      const stats = await service.stats();

      // Chỉ tính row test (DB có seed sẵn alert thật).
      expect(stats.byStatus.pending).toBeGreaterThanOrEqual(2);
      expect(stats.byStatus.acknowledged).toBeGreaterThanOrEqual(1);
      expect(stats.byStatus.resolved).toBeUndefined();
      expect(stats.bySeverity.high).toBeGreaterThanOrEqual(1);
      expect(stats.bySeverity.medium).toBeGreaterThanOrEqual(1);
      expect(stats.bySeverity.low).toBeGreaterThanOrEqual(1);
      // `count` phải là number, không phải string (TypeORM raw trả string).
      expect(typeof stats.byStatus.pending).toBe('number');
      expect(typeof stats.bySeverity.high).toBe('number');
    } finally {
      await cleanup();
    }
  });

  it('stats: bỏ row đã soft-delete', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new AlertService(db);

      const before = await service.stats();
      await db
        .update(alerts)
        .set({ deletedAt: new Date().toISOString() })
        .where(eq(alerts.id, 'al-test-ack'));
      const after = await service.stats();

      // `byStatus` là object **thưa** (chỉ có key thực sự tồn tại) — nên sau
      // khi xoá hết row `acknowledged`, key biến mất hoàn toàn chứ không thành 0.
      expect(before.byStatus.acknowledged).toBe(1);
      expect(after.byStatus.acknowledged).toBeUndefined();
    } finally {
      await cleanup();
    }
  });
});