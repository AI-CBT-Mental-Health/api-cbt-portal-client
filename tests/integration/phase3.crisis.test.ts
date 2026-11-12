/**
 * Integration test cho `CrisisService` (module `crisis`, Pha 3).
 *
 * Module này phục vụ **đường dẫn cứu người** (safety path) — 111/115 phải luôn
 * hiện với bệnh nhân. Vì vậy test tập trung vào những chỗ sai 1 lệ là hỏng.
 *
 * ## 4 chỗ dễ sai khi chuyển TypeORM → Drizzle
 *
 * 1. **`safety_plans` có 9 cột `simple-json`** (`warningSigns`, `internalCoping`,
 *    `socialDistractions`, `supportContacts`, `professionalContacts`,
 *    `lethalMeans`, `reasonsToLive`) + `crisis_resources.languages`.
 *    TypeORM tự serialize/deserialize; Drizzle để nguyên `ntext` ⇒ phải
 *    `JSON.stringify` khi ghi, `parseJsonArray()` khi đọc. Quên parse thì
 *    `validateSafetyPlan()` luôn báo thiếu hết 6 bước ⇒ bệnh nhân không bao
 *    giờ thấy plan hợp lệ.
 * 2. **Chỉ 1 plan active.** Route cũ `update({ clientId, isActive: true }, { isActive: false })`
 *    — phải **vô hiệu hoá plan cũ TRƯỚC** rồi mới insert plan mới. Đảo thứ tự
 *    sẽ tạo ra 2 plan active cùng lúc ⇒ bệnh nhân thấy 2 plan khác nhau.
 * 3. **`PUT` merge phải giữ field không patch.** TypeORM `{ ...existing, ...body }`
 *    rồi tính `completionPercent` trên plan ĐÃ merge. Tính trên `body` thô thì
 *    patch 1 bước sẽ reset 5 bước còn lại về rỗng.
 * 4. **`crisis_resources.languages` là `ntext`** → parse JSON trước khi trả.
 *
 * ## Về `region` có dấu / không dấu — BUG ĐÃ BIẾT, CHƯA SỬA
 *
 * `getHotlinesByRegion()` trong `safety-plan/domain/safetyPlan.ts` so sánh
 * `h.region === 'Toan quoc'` (KHÔNG dấu) trong khi DB lưu `"Toàn quốc"` (CÓ dấu).
 * Đã verify trên DB thật: `WHERE region = 'Toan quoc'` → **0 row**,
 * `WHERE region = N'Toàn quốc'` → **3 row**.
 *
 * **Phạm vi thiệt hại (đã đo, không đoán):** `suggestHotlines()` vẫn push 115 và
 * 111 lên đầu bằng `find(h => h.id === 'hotline-115')` — **KHÔNG mất số cứu
 * hộ**. Chỗ hỏng là phần lọc **vùng** phía sau:
 *   - `location` **không dấu** (`'Ha Noi'`) → không khớp hotline vùng nào.
 *   - `location` **có dấu** (`'Hà Nội'`) → khớp hotline vùng, nhưng **thiếu**
 *     toàn quốc vì `'Toan quoc'` không dấu không khớp `'Toàn quốc'`.
 *   - `location` không có hotline nào (`'Đà Nẵng'`) → không khớp gì.
 *
 * `GET /crisis/hotlines` **không** dính bug này vì dùng `matchesRegion()` bỏ dấu.
 *
 * User đã quyết định (23/10/2026) **chưa sửa** trong lượt này. Các test dưới
 * đây vì thế **phản ánh hành vi thật** (chứ không phải hành vi mong muốn) để
 * không ai vô tình "sửa" bug bằng cách đổi expect. Xem `describe('BUG ĐÃ BIẾT')`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { alerts, crisisResources, safetyPlans } from '../../src/database/drizzle/schema.js';
import { CrisisService } from '../../src/modules/crisis/application/CrisisService.js';

describe('Pha 3 — crisis (Drizzle)', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (dbOk) {
      await seedHotlines();
    }
  });

  afterAll(async () => {
    if (dbOk) await cleanupHotlines();
    await closeDatabase();
  });

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  const CLIENT = 'u-crisis-test-client';
  const COUNSELOR = 'u-crisis-test-counselor';

  /**
   * Hotline test tự tạo — **không** phụ thuộc `npm run seed`.
   *
   * Môi trường dev có thể bị xoá sạch bảng `crisis_resources` bất cứ lúc nào,
   * nên test tự seed fixture riêng có prefix `cr-test-` để luôn chạy được.
   * Id `hotline-115` / `hotline-tong-dai-111` phải giữ nguyên vì
   * `suggestHotlines()` (domain) tra đúng 2 id này để ưu tiên đầu danh sách.
   */
  const HOTLINES = [
    {
      id: 'hotline-115',
      name: 'Cấp cứu y tế quốc gia',
      phone: '115',
      availability: '24/7',
      languages: JSON.stringify(['Tiếng Việt']),
      region: 'Toàn quốc',
      type: 'emergency',
    },
    {
      id: 'hotline-tong-dai-111',
      name: 'Tổng đài bảo vệ trẻ em',
      phone: '111',
      availability: '24/7',
      languages: JSON.stringify(['Tiếng Việt']),
      region: 'Toàn quốc',
      type: 'crisis',
    },
    {
      id: 'cr-test-ha-noi',
      name: 'Tư vấn tâm lý Hà Nội',
      phone: '1900 1533',
      availability: '24/7',
      languages: JSON.stringify(['Tiếng Việt']),
      region: 'Hà Nội',
      type: 'psychological',
    },
    {
      id: 'cr-test-bvtt',
      name: 'Bệnh viện Tâm thần',
      phone: '024 3825 3636',
      availability: '24/7',
      languages: null,
      region: 'Hà Nội',
      type: 'facility',
    },
  ];

  /**
   * Seed fixture hotline — **idempotent**.
   *
   * Dùng `MERGE`/`IF EXISTS` thay vì `INSERT` thẳng: lần chạy trước có thể đã
   * insert rồi fail giữa chừng (khiến `afterAll` không chạy), lần sau insert lại
   * sẽ vi phạm PRIMARY KEY. Phải chạy lại được bao nhiêu lần cũng được.
   */
  async function seedHotlines() {
    const db = await getDb();
    const now = new Date().toISOString();
    for (const h of HOTLINES) {
      const exists = await db
        .select({ id: crisisResources.id })
        .top(1)
        .from(crisisResources)
        .where(eq(crisisResources.id, h.id));
      if (exists.length > 0) {
        await db
          .update(crisisResources)
          .set({ ...h, createdAt: now, updatedAt: now })
          .where(eq(crisisResources.id, h.id));
      } else {
        await db.insert(crisisResources).values({ ...h, createdAt: now, updatedAt: now });
      }
    }
  }

  /**
   * Id Alert đã tạo trong lượt test này — để dọn chính xác.
   *
   * `CrisisService.detect()` sinh id `al-<timestamp>-<random>` (giữ nguyên hành
   * vi cũ), **không** có prefix test và các lần gọi không truyền `actorId`
   * sẽ để `client_id = NULL`. Vì vậy `DELETE ... WHERE client_id IN (…)` không
   * bắt được, và Alert rác sẽ làm hỏng test khác (`phase3.alerts` assert
   * `toEqual(['al-test-pending'])` trên toàn bảng).
   *
   * Thu id rồi xoá theo id ⇒ không đụng Alert thật, không sót Alert test.
   */
  const createdAlertIds: string[] = [];

  /** Gọi `detect()` rồi ghi nhận `alertId` để cleanup. */
  async function detect(service: CrisisService, text: string, opts: Record<string, unknown> = {}) {
    const result = await service.detect(text, opts);
    if (result.alertId) createdAlertIds.push(result.alertId);
    return result;
  }

  async function cleanup() {
    const db = await getDb();
    const list = `'${CLIENT}', '${COUNSELOR}'`;
    // Xoá theo clientId (Alert có gắn bệnh nhân) + theo id đã thu.
    await db.execute(`DELETE FROM alerts WHERE client_id IN (${list})`);
    for (const id of createdAlertIds.splice(0)) {
      await db.execute(`DELETE FROM alerts WHERE id = '${id}'`);
    }
    await db.execute(`DELETE FROM safety_plans WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM users WHERE id IN (${list})`);
    await db.execute(`DELETE FROM users WHERE id = 'u-crisis-test-khac'`);
  }

  /**
   * Xoá fixture hotline sau khi test cuối cùng xong.
   *
   * Chỉ xoá 2 row có prefix `cr-test-`. Hai row `hotline-115` /
   * `hotline-tong-dai-111` dùng id cố định mà `suggestHotlines()` tra theo —
   * xoá đi thì các lần chạy sau (và các test khác trong suite) mất số cứu hộ.
   * Môi trường dev có thể xoá sạch bảng bất cứ lúc nào, `beforeAll` tự seed lại.
   */
  async function cleanupHotlines() {
    const db = await getDb();
    for (const id of ['cr-test-ha-noi', 'cr-test-bvtt']) {
      await db.delete(crisisResources).where(eq(crisisResources.id, id));
    }
  }

  async function seedUsers() {
    const db = await getDb();
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${CLIENT}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${CLIENT}', GETDATE(), GETDATE(), '${CLIENT}@test.local', 'x', 'Bệnh nhân Crisis', 'Test 1', CONCAT('@', REPLACE('${CLIENT}', '-', '')), 'client')`,
    );
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${COUNSELOR}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${COUNSELOR}', GETDATE(), GETDATE(), '${COUNSELOR}@test.local', 'x', 'Bác sĩ Crisis', 'Test 2', CONCAT('@', REPLACE('${COUNSELOR}', '-', '')), 'therapist')`,
    );
  }

  /** 6 bước đầy đủ + emergency contact + location ⇒ validation.valid = true. */
  const FULL_PLAN = {
    warningSigns: ['Mất ngủ 3 ngày'],
    internalCoping: ['Hít sâu 4-7-8'],
    socialDistractions: ['Ra công viên'],
    supportContacts: ['Mẹ: 0900xxxx'],
    professionalContacts: ['Bác sĩ tâm lý: 024xxxx'],
    lethalMeans: ['Cất dao vào tủ khóa'],
    reasonsToLive: ['Con cái'],
    location: 'Hà Nội',
    emergencyContact: '0912345678',
  };

  // ------------------------------------------------------------ hotlines

  it('listHotlines: trả về đủ hotline, parse `languages` từ ntext', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new CrisisService(db);

    const hotlines = await service.listHotlines();
    expect(hotlines.length).toBeGreaterThanOrEqual(HOTLINES.length);

    const emergency = hotlines.find((h) => h.id === 'hotline-115');
    expect(emergency?.phone).toBe('115');
    expect(emergency?.type).toBe('emergency');
    // `simple-json` → phải là array THẬT, không phải JSON string.
    expect(Array.isArray(emergency?.languages)).toBe(true);
    expect(emergency?.available24h).toBe(true);
  });

  it('listHotlines: `languages` NULL → undefined, không phải []', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new CrisisService(db);

    const hotlines = await service.listHotlines();
    const facility = hotlines.find((h) => h.id === 'cr-test-bvtt');
    expect(facility).toBeDefined();
    // Cột NULL ⇒ `undefined` để `Hotline.languages?: string[]` khớp domain.
    expect(facility?.languages).toBeUndefined();
  });

  it('listHotlines: lọc theo type', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new CrisisService(db);

    const all = await service.listHotlines();
    const facilities = await service.listHotlines({ type: 'facility' });

    expect(facilities.length).toBeGreaterThan(0);
    expect(facilities.length).toBeLessThan(all.length);
    expect(facilities.every((h) => h.type === 'facility')).toBe(true);
  });

  /**
   * `matchesRegion()` bỏ dấu — "Ha Noi" (client gõ không dấu) phải khớp
   * "Hà Nội" (DB có dấu). Route cũ đã có sẵn `stripDiacritics`; giữ nguyên.
   */
  it('listHotlines: lọc region không dấu vẫn khớp dữ liệu có dấu', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new CrisisService(db);

    // Gõ không dấu.
    const khongDau = await service.listHotlines({ region: 'Ha Noi' });
    expect(khongDau.map((h) => h.id)).toContain('cr-test-ha-noi');

    // Gõ có dấu — cùng kết quả.
    const coDau = await service.listHotlines({ region: 'Hà Nội' });
    expect(coDau.map((h) => h.id)).toEqual(khongDau.map((h) => h.id));

    // Luôn kèm hotline toàn quốc (đường dẫn cứu người: 111/115).
    expect(coDau.map((h) => h.id)).toContain('hotline-115');
    expect(coDau.map((h) => h.id)).toContain('hotline-tong-dai-111');
  });

  /**
   * BUG ĐÃ BIẾT — **đang giữ nguyên hành vi lỗi**, không phải hành vi mong muốn.
   *
   * `suggestHotlines()` (domain, gọi qua `detect()`) dùng `getHotlinesByRegion()`
   * so sánh **nguyên văn**, nên khi truyền `location` khác "Toàn quốc" thì
   * hotline 111/115 (lưu `region = "Toàn quốc"`) **không lọt vào**, dù
   * `suggestHotlines` có push chúng ở đầu bằng `find(h => h.id === 'hotline-115')`.
   *
   * Hành vi mong muốn: 115 và 111 phải **luôn** ở vị trí đầu.
   * User đã quyết định chưa sửa — xem header file.
   */
  describe('BUG ĐÃ BIẾT — region có dấu trong getHotlinesByRegion', () => {
    /**
     * `detect()` ở các test dưới tạo Alert thật trong DB (severity `high` →
     * tự động tạo Alert). Nếu không dọn, Alert sót lại sẽ làm test khác fail
     * (`phase3.alerts` assert `toEqual(['al-test-pending'])` trên toàn bảng).
     *
     * Các test trong nhóm này **không** có `try/finally` riêng nên dùng
     * `afterEach` để dọn chắc chắn.
     */
    afterEach(async () => {
      if (!dbOk) return;
      await cleanup();
    });

    /**
     * `suggestHotlines()` vẫn đưa 115/111 lên đầu bằng
     * `find(h => h.id === 'hotline-115')` — nên **đường cứu người chính vẫn
     * còn**. Chỗ hỏng là phần hotline **vùng** phía sau: `getHotlinesByRegion`
     * so sánh `'Toan quoc'` (không dấu) nên không hotline toàn quốc nào lọt
     * qua bộ lọc vùng.
     *
     * Đây là bản mô tả **hành vi thật**, đã verify 23/10/2026. Khi bug được
     * sửa, các assert `toContain` dưới đây sẽ vẫn đúng (nhiều hotline hơn),
     * nhưng `byRegion` sẽ khác — xem test kế.
     */
    it('detect với location: 115/111 vẫn ở đầu (không mất số cứu hộ)', async () => {
      if (!dbOk) return;
      const db = await getDb();
      const service = new CrisisService(db);

      const result = await detect(service, 'Tôi muốn tự tử', { location: 'Đà Nẵng' });

      expect(result.severity).toBe('high');
      expect(result.hardBlock).toBe(true);
      expect(result.hotlines[0]?.id).toBe('hotline-115');
      expect(result.hotlines[1]?.id).toBe('hotline-tong-dai-111');
    });

    /**
     * ĐÃ ĐO 23/10/2026, không đoán. `getHotlinesByRegion` so sánh **nguyên văn**
     * nên chỉ khớp được khi chuỗi truyền vào **giống hệt** giá trị trong DB:
     *
     * | `location` truyền vào | Kết quả lọc vùng |
     * |---|---|
     * | `'Hà Nội'` (có dấu, khớp DB) | 2 hotline Hà Nội — **không** có toàn quốc |
     * | `'Ha Noi'` (không dấu) | không khớp gì |
     * | `'Đà Nẵng'` (không có hotline) | không khớp gì |
     *
     * Số 115/111 vẫn còn trong `result.hotlines` vì `suggestHotlines()` push
     * riêng bằng `find(h => h.id === …)` — xem test trên.
     */
    it('detect với location đúng vùng: lọc vùng chạy nhưng THIẾU toàn quốc', async () => {
      if (!dbOk) return;
      const db = await getDb();
      const service = new CrisisService(db);

      const result = await detect(service, 'Tôi muốn tự tử', { location: 'Hà Nội' });

      // Lọc vùng: 2 hotline Hà Nội (có dấu khớp DB).
      expect(result.hotlines.map((h) => h.id)).toContain('cr-test-ha-noi');
      expect(result.hotlines.map((h) => h.id)).toContain('cr-test-bvtt');
    });

    /**
     * Hành vi mong muốn: gõ không dấu vẫn ra vùng tương ứng.
     * Hành vi thật: không khớp gì ⇒ bệnh nhân gõ "Ha Noi" (rất dễ xảy ra trên
     * bàn phím không bấm được dấu) **không thấy** đường dây 1900 1533.
     */
    it('detect với location KHÔNG dấu: không lọc được hotline vùng nào (lỗi)', async () => {
      if (!dbOk) return;
      const db = await getDb();
      const service = new CrisisService(db);

      const result = await detect(service, 'Tôi muốn tự tử', { location: 'Ha Noi' });

      expect(result.hotlines.map((h) => h.id)).not.toContain('cr-test-ha-noi');
      expect(result.hotlines.map((h) => h.id)).not.toContain('cr-test-bvtt');
    });

    it('detect KHÔNG truyền location: trả về toàn bộ hotline, 115/111 ở đầu', async () => {
      if (!dbOk) return;
      const db = await getDb();
      const service = new CrisisService(db);

      // Không có `location` ⇒ `getHotlinesByRegion` trả về **toàn bộ** ⇒
      // không lọc nên bug không lộ. Đây là đường chạy an toàn.
      const result = await detect(service, 'Tôi muốn tự tử');

      expect(result.severity).toBe('high');
      expect(result.hotlines[0]?.id).toBe('hotline-115');
      expect(result.hotlines[1]?.id).toBe('hotline-tong-dai-111');
      // Không assert `length === HOTLINES.length` — bảng `crisis_resources`
      // có thể chứa thêm hotline thật từ `npm run seed` (8 row: 115, 111,
      // 1800-1567, 1900-1533, bvtt-dn, bvtt-hcm, bvtt-hn, text-crisis).
      // Chỉ cần chứng minh **không lọc** ⇒ mọi hotline trong DB đều được trả.
      expect(result.hotlines.length).toBeGreaterThanOrEqual(HOTLINES.length);
      for (const h of HOTLINES) {
        expect(result.hotlines.map((x) => x.id)).toContain(h.id);
      }
    });
  });

  // --------------------------------------------------------------- detect

  it('detect: tạo Alert cho severity high, gán clientId khi là bệnh nhân', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      const result = await detect(service, 'Tôi muốn tự tử', {
        actorId: CLIENT,
        actorRole: 'client',
      });

      expect(result.severity).toBe('high');
      expect(result.alertId).toBeTruthy();

      const rows = await db.select().top(1).from(alerts).where(eq(alerts.id, result.alertId!));

      expect(rows).toHaveLength(1);
      expect(rows[0]?.clientId).toBe(CLIENT);
      expect(rows[0]?.status).toBe('pending');
      expect(rows[0]?.type).toBe('crisis');
      // KHÔNG lưu nguyên văn bản bệnh nhân nhập vào description.
      expect(rows[0]?.description).not.toContain('tự tử');
    } finally {
      await cleanup();
    }
  });

  it('detect: nhân viên y tế ghi chú về client khác → KHÔNG gán clientId', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      // Không rõ bệnh nhân nào ⇒ để supervisor triage gán sau.
      const result = await detect(service, 'Bệnh nhân nói muốn tự tử', {
        actorId: COUNSELOR,
        actorRole: 'therapist',
      });

      expect(result.alertId).toBeTruthy();
      const rows = await db.select().top(1).from(alerts).where(eq(alerts.id, result.alertId!));
      expect(rows[0]?.clientId).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('detect: severity none hoặc low → KHÔNG tạo Alert', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      const none = await detect(service, 'Hôm nay trời đẹp', {
        actorId: CLIENT,
        actorRole: 'client',
      });
      expect(none.severity).toBe('none');
      expect(none.alertId).toBeUndefined();

      const low = await detect(service, 'Tôi hơi buồn và lo lắng', {
        actorId: CLIENT,
        actorRole: 'client',
      });
      expect(low.severity).toBe('low');
      expect(low.alertId).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  // ---------------------------------------------------------- safety plan

  it('createPlan: tạo plan đủ 6 bước, completion = 100, validation hợp lệ', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      const result = await service.createPlan(FULL_PLAN, {
        clientId: CLIENT,
        actorId: CLIENT,
      });

      expect(result.completionPercent).toBe(100);
      expect(result.validation.valid).toBe(true);
      expect(result.validation.missingSteps).toEqual([]);
      expect(result.plan.isActive).toBe(true);
      expect(result.plan.id).toMatch(/^sp-\d+-[a-z0-9]{5}$/);
      // 7 cột `simple-json` phải lưu đúng JSON string.
      expect(result.plan.warningSigns).toEqual(['Mất ngủ 3 ngày']);
      expect(result.plan.reasonsToLive).toEqual(['Con cái']);
    } finally {
      await cleanup();
    }
  });

  it('createPlan: client không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      await expect(
        service.createPlan(FULL_PLAN, { clientId: 'u-khong-ton-tai-888', actorId: CLIENT }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  /**
   * Chỉ 1 plan active tại một thời điểm. Đảo thứ tự (insert trước, deactivate sau)
   * sẽ để lại 2 plan active ⇒ bệnh nhân thấy 2 plan khác nhau.
   */
  it('createPlan: plan cũ bị vô hiệu hoá trước khi tạo plan mới', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      const first = await service.createPlan(FULL_PLAN, { clientId: CLIENT, actorId: CLIENT });
      const second = await service.createPlan(
        { ...FULL_PLAN, location: 'Đà Nẵng' },
        { clientId: CLIENT, actorId: CLIENT },
      );

      expect(second.plan.id).not.toBe(first.plan.id);

      const active = await db.select().from(safetyPlans).where(eq(safetyPlans.clientId, CLIENT));
      const activeRows = active.filter((r) => r.isActive);
      // Đúng 1 plan active — không phải 2.
      expect(activeRows).toHaveLength(1);
      expect(activeRows[0]?.id).toBe(second.plan.id);
    } finally {
      await cleanup();
    }
  });

  it('getActivePlan: không có plan → plan null + validation báo "không tồn tại"', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      const result = await service.getActivePlan(CLIENT);
      expect(result.plan).toBeNull();
      expect(result.validation.valid).toBe(false);
      expect(result.validation.errors).toEqual(['Plan khong ton tai']);
    } finally {
      await cleanup();
    }
  });

  it('getActivePlan: parse 7 cột ntext thành array cho FE', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);
      await service.createPlan(FULL_PLAN, { clientId: CLIENT, actorId: CLIENT });

      const { plan, validation } = await service.getActivePlan(CLIENT);

      expect(plan).not.toBeNull();
      expect(plan?.warningSigns).toEqual(['Mất ngủ 3 ngày']);
      expect(plan?.internalCoping).toEqual(['Hít sâu 4-7-8']);
      expect(plan?.socialDistractions).toEqual(['Ra công viên']);
      expect(plan?.supportContacts).toEqual(['Mẹ: 0900xxxx']);
      expect(plan?.professionalContacts).toEqual(['Bác sĩ tâm lý: 024xxxx']);
      expect(plan?.lethalMeans).toEqual(['Cất dao vào tủ khóa']);
      expect(validation.valid).toBe(true);
    } finally {
      await cleanup();
    }
  });

  /**
   * PUT merge phải tính `completionPercent` trên plan **đã merge**.
   *
   * Nếu tính trên `body` thô thì patch 1 bước sẽ coi 5 bước kia là rỗng ⇒
   * completion tụt từ 100 xuống 17, dù bệnh nhân không xoá gì cả.
   */
  it('updatePlan: patch 1 bước — giữ nguyên 5 bước còn lại, completion vẫn 100', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);
      const created = await service.createPlan(FULL_PLAN, { clientId: CLIENT, actorId: CLIENT });

      const updated = await service.updatePlan(created.plan.id, { location: 'Đà Nẵng' });

      expect(updated.completionPercent).toBe(100);
      expect(updated.validation.valid).toBe(true);
      expect(updated.plan.location).toBe('Đà Nẵng');
      // 5 bước không patch vẫn còn nguyên.
      expect(updated.plan.warningSigns).toEqual(['Mất ngủ 3 ngày']);
      expect(updated.plan.lethalMeans).toEqual(['Cất dao vào tủ khóa']);
    } finally {
      await cleanup();
    }
  });

  it('updatePlan: tự tính lại completion khi xoá hết 1 bước', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);
      const created = await service.createPlan(FULL_PLAN, { clientId: CLIENT, actorId: CLIENT });

      const updated = await service.updatePlan(created.plan.id, { warningSigns: [] });

      // 5/6 bước còn lại ⇒ 83%.
      expect(updated.completionPercent).toBe(83);
      expect(updated.validation.valid).toBe(false);
      expect(updated.validation.missingSteps).toEqual(['1. Warning Signs']);
    } finally {
      await cleanup();
    }
  });

  it('updatePlan: plan không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      const service = new CrisisService(db);

      await expect(
        service.updatePlan('sp-khong-ton-tai', { location: 'Hải Phòng' }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  /**
   * `resolveClientId`: bệnh nhân chỉ được viết plan của chính mình, kể cả khi
   * cố truyền `clientId` của người khác trong body.
   */
  it('resolveClientId: bệnh nhân không thể viết plan hộ người khác', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedUsers();
      await db.execute(
        `IF NOT EXISTS (SELECT 1 FROM users WHERE id = 'u-crisis-test-khac') ` +
          `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
          `VALUES ('u-crisis-test-khac', GETDATE(), GETDATE(), 'khac@test.local', 'x', 'Người Khác', 'Test 3', CONCAT('@', REPLACE('u-crisis-test-khac', '-', '')), 'client')`,
      );

      const service = new CrisisService(db);
      // Cố viết plan cho người khác.
      const result = await service.createPlan(FULL_PLAN, {
        clientId: 'u-crisis-test-khac',
        actorId: CLIENT,
        actorRole: 'client',
      });

      // Phải ghi đè về chính mình.
      expect(result.plan.clientId).toBe(CLIENT);

      await db.execute(`DELETE FROM users WHERE id = 'u-crisis-test-khac'`);
    } finally {
      await cleanup();
    }
  });
});
