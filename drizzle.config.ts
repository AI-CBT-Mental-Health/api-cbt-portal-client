/**
 * Cấu hình Drizzle Kit (drizzle-kit CLI: introspect + migrate).
 *
 * Mục tiêu: introspect 56 bảng đã tồn tại trong MSSQL container `cbt-mssql`
 * thành schema TypeScript, KHÔNG tự sinh migration ghi vào DB.
 *
 * Lý do thiết kế:
 * - `dialect: "mssql"` — Drizzle 1.x đã hỗ trợ stable từ 2024.
 * - `schemaFilter: ["dbo"]` — lọc đúng schema DBO mà TypeORM hiện dùng
 *   (`SnakeNamingStrategy` + `@Entity('xxx')` không đụng schema name).
 * - `tablesFilter: ["*"]` — introspect tất cả bảng (kể cả `migrations`,
 *   `__drizzle_migrations` sau này).
 * - Không khai báo biến `url` cứng — đọc qua dotenv để không log secret.
 * - `out` trỏ về `src/database/drizzle/meta/` để giữ schema/relations.ts ở
 *   package source (`src/database/drizzle/schema.ts`).
 */
import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
  // Fail-fast: khong in gia tri bien, chi canh thieu config.
  throw new Error(
    '[drizzle.config] Thieu bien moi truong DB_*. Hay kiem tra .env.development.',
  );
}

const user = encodeURIComponent(process.env.DB_USER);
const password = encodeURIComponent(process.env.DB_PASSWORD ?? '');
const host = process.env.DB_HOST;
const port = process.env.DB_PORT ?? '1433';
const database = process.env.DB_NAME;

// Chuoi connection MSSQL cho `drizzle-kit pull` / `drizzle-kit migrate`.
// Driver `mssql` duoc Drizzle dung noi bo qua `drizzle-orm/node-mssql`.
const url = `mssql://${user}:${password}@${host}:${port}/${database}`;

export default defineConfig({
  dialect: 'mssql',
  schema: './src/database/drizzle/schema.ts',
  out: './src/database/drizzle/migrations',
  dbCredentials: {
    url,
    // Tuong thich tu CMD 18 tro len (encryption mac dinh cho MSSQL).
    options: {
      encrypt: false,
      trustServerCertificate: true,
      enableArithAbort: true,
    },
  },
  schemaFilter: ['dbo'],
  tablesFilter: ['users', 'refresh_tokens', 'phq9_assessments', 'alerts'],
  // Gioi han 4 bang pho bien de `pull --init` sinh schema nhanh va an toan.
  // Sau khi verify pipeline hoat dong, mo rong dan trong giai doan sau.
  verbose: true,
  strict: true,
});
