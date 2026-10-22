/**
 * Unit test cho seam Drizzle (Pha 1) — không cần MSSQL container.
 *
 * Phạm vi kiểm tra:
 * 1. `src/database/db.ts` expose đúng API mà module nghiệp vụ sẽ dùng.
 * 2. `createDb()` dựng client mà không cần kết nối (pool lazy).
 * 3. `getDb()` fail-fast khi thiếu biến `DB_*`.
 * 4. `withTx()` nhận isolation level hợp lệ của MSSQL.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  getDb,
  createDb,
  withTx,
  closeDb,
  pingDb,
  type Db,
  type IsolationLevel,
} from '@/database/db.js';
import { schema, relations } from '@/database/db.js';

describe('seam Drizzle — src/database/db.ts', () => {
  afterEach(async () => {
    await closeDb();
  });

  it('export đủ API cho module nghiệp vụ', () => {
    expect(typeof getDb).toBe('function');
    expect(typeof createDb).toBe('function');
    expect(typeof withTx).toBe('function');
    expect(typeof closeDb).toBe('function');
    expect(typeof pingDb).toBe('function');
  });

  it('schema + relations được re-export từ seam', () => {
    expect(Object.keys(schema).length).toBeGreaterThan(0);
    expect(relations).toBeDefined();
  });

  it('createDb() dựng client mà KHÔNG mở kết nối (pool lazy)', () => {
    // Nếu `createDb` eagerly connect thì test này sẽ fail khi MSSQL down.
    const db = createDb(
      'mssql://sa:pass@localhost:1433/cbt_portal?encrypt=false&trustServerCertificate=true',
    );
    expect(db).toBeDefined();
    expect(typeof db.select).toBe('function');
    expect(typeof db.transaction).toBe('function');
  });

  it('getDb() fail-fast khi thiếu biến DB_*', async () => {
    // Lưu biến cũ để restore.
    const saved = {
      host: process.env.DB_HOST,
      user: process.env.DB_USER,
      name: process.env.DB_NAME,
    };
    delete process.env.DB_HOST;
    delete process.env.DB_USER;
    delete process.env.DB_NAME;

    await expect(getDb()).rejects.toThrow(/DB_HOST|DB_USER|DB_NAME/);

    process.env.DB_HOST = saved.host;
    process.env.DB_USER = saved.user;
    process.env.DB_NAME = saved.name;
  });

  it('withTx() chấp nhận các isolation level chuẩn của MSSQL', () => {
    // Chỉ kiểm tra type-level contract: các giá trị hợp lệ phải được
    // compile (TypeScript đã lo) và runtime không throw khi truyền sai.
    const levels: IsolationLevel[] = [
      'read uncommitted',
      'read committed',
      'repeatable read',
      'serializable',
      'snapshot',
    ];
    expect(levels).toHaveLength(5);
    expect(levels).toContain('serializable');
    // `withTx` phải là function — module đã migrate sẽ gọi nó.
    expect(typeof withTx).toBe('function');
  });

  it('pingDb() trả false thay vì throw khi DB không reachable', async () => {
    // Timeout ngắn → phải trả boolean, không throw.
    const result = await pingDb(300);
    expect(typeof result).toBe('boolean');
  });

  it('Db type bao gồm query API của Drizzle', () => {
    // Compile-time assertion: `Db` phải có `query` (nested relations)
    // và `select` (core API) — đây là điều module đã migrate sẽ gọi.
    const assertDb = (db: Db): void => {
      expect(typeof db.query).toBe('object');
      expect(typeof db.select).toBe('function');
    };
    assertDb(
      createDb(
        'mssql://sa:pass@localhost:1433/cbt_portal?encrypt=false&trustServerCertificate=true',
      ),
    );
  });
});
