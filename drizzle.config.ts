/**
 * Cấu hình Drizzle Kit (drizzle-kit CLI: introspect + generate + migrate).
 *
 * Mục tiêu: vừa introspect schema từ MSSQL container `cbt-mssql` thành
 * TypeScript (`drizzle-kit pull`), vừa sinh + áp migration
 * (`drizzle-kit generate` → `drizzle-kit migrate`).
 *
 * ## Vì sao version này
 *
 * `drizzle-kit@0.30.x` KHÔNG hỗ trợ dialect `mssql` (không có
 * `src/dialects/mssql/` trong package). Chỉ từ `drizzle-kit@1.0.0-rc.5`
 * mới có `pull-mssql` / `introspect.ts` / `payload-mssql.ts`.
 * Vì vậy `drizzle-orm` và `drizzle-kit` phải cùng version `1.0.0-rc.5`.
 *
 * Trên dialect mssql, rc.5 sinh đủ `CREATE INDEX`, `FOREIGN KEY`, `UNIQUE`
 * và `CHECK` constraint — không cần vá tay các phần này.
 *
 * ## Cấu hình quan trọng
 *
 * - `dialect: "mssql"` — dialect duy nhất hỗ trợ SQL Server.
 * - `introspect.casing: "camel"` — sinh property TypeScript ở dạng camelCase
 *   (`passwordHash`) kèm tên cột SQL gốc (`"password_hash"`). Khớp với
 *   cách viết tay trong `src/database/drizzle/tables/*.ts`.
 * - `dbCredentials.url` — chuỗi `mssql://` kèm query param
 *   `encrypt=false&trustServerCertificate=true`. Driver `mssql@12` mặc
 *   định `encrypt: true` và sẽ fail với chứng thư tự ký của container.
 * - `out` — thư mục migration của drizzle-kit. `DRIZZLE_OUT` cho phép
 *   trỏ tạm khi chạy `pull` (lệnh này ghi `schema.ts` + snapshot vào `out`).
 */
import { config as loadEnv } from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'drizzle-kit';

/**
 * Load biến môi trường.
 *
 * `dotenv/config` mặc định chỉ đọc `.env` — nhưng project dùng
 * `.env.development` (xem `npm run dev`). Nên ta thử theo thứ tự:
 * `.env.development` → `.env`.
 *
 * Không đọc `.env` bằng `Read` tool (chứa secret) — chỉ inject vào
 * process.env ở đây.
 */
for (const envFile of ['.env.development', '.env']) {
  const envPath = resolve(process.cwd(), envFile);
  if (existsSync(envPath)) {
    loadEnv({ path: envPath });
    break;
  }
}

if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
  // Fail-fast: không in giá trị biến, chỉ cảnh báo thiếu config.
  throw new Error(
    '[drizzle.config] Thiếu biến môi trường DB_*. Hãy kiểm tra .env.development.',
  );
}

const user = encodeURIComponent(process.env.DB_USER);
const password = encodeURIComponent(process.env.DB_PASSWORD ?? '');
const host = process.env.DB_HOST;
const port = process.env.DB_PORT ?? '1433';
const database = process.env.DB_NAME;

// Chuỗi connection MSSQL cho `drizzle-kit pull` / `drizzle-kit migrate`.
// Driver `mssql` được drizzle-kit import nội bộ qua `drizzle-orm/node-mssql`.
// `encrypt=false` + `trustServerCertificate=true` là bắt buộc với container
// dev dùng chứng thư tự ký.
const url =
  `mssql://${user}:${password}@${host}:${port}/${database}` +
  `?encrypt=false&trustServerCertificate=true`;

/**
 * Thư mục output của drizzle-kit.
 *
 * Mặc định: `src/database/drizzle/migrations` — nơi chứa migration do
 * `drizzle-kit generate` sinh ra và `drizzle-kit migrate` áp vào DB.
 *
 * `DRIZZLE_OUT` dùng cho lần `pull` đầu tiên: lệnh này ghi `schema.ts`
 * + `snapshot.json` + `migration.sql` vào `out`, nên ta trỏ ra thư mục tạm
 * rồi mới chép `schema.ts` về `src/database/drizzle/`.
 */
const out = process.env.DRIZZLE_OUT ?? './src/database/drizzle/migrations';

export default defineConfig({
  dialect: 'mssql',
  out,
  /**
   * Schema TypeScript dùng làm nguồn cho `drizzle-kit generate`.
   *
   * Không có field này thì `generate` không biết đọc schema file nào →
   * chỉ `pull` (introspect) chạy được. File `schema.ts` là barrel export
   * từ `src/database/drizzle/tables/*.ts`.
   */
  schema: './src/database/drizzle/schema.ts',
  dbCredentials: {
    url,
  },
  /**
   * Lọc schema — TypeORM hiện dùng `SnakeNamingStrategy` + `@Entity('xxx')`
   * nên không đụng schema name, mọi bảng nằm trong `dbo`.
   *
   * Thêm `archive`: 8 bảng archive có schema riêng (xem
   * `src/database/drizzle/tables/archive.ts`) — `generate` cần thấy chúng
   * để sinh migration `CREATE SCHEMA archive` + `CREATE TABLE archive.*`.
   */
  schemaFilter: ['dbo', 'archive'],
  /**
   * Sinh property camelCase kèm tên cột SQL gốc.
   * Ví dụ: `passwordHash: nvarchar("password_hash", ...)`.
   */
  introspect: {
    casing: 'camel',
  },
  /**
   * Bảng `migrations` là của TypeORM — drizzle-kit không cần introspect nó,
   * và tên bảng của drizzle-kit (`__drizzle_migrations`) cũng tách riêng.
   */
  tablesFilter: ['*', '!migrations'],
  verbose: true,
});
