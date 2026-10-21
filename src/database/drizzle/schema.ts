/**
 * Drizzle schema — entry point tổng hợp.
 *
 * Pha 0 dựng nền tảng: 4 bảng đầu để verify pipeline + intellisense trước
 * khi mở rộng ra 56 bảng ở các pha tiếp theo.
 *
 * Ten file bang dat theo snake_case (khop DB), không theo camelCase PascalCase
 * cua entity TypeORM — Drizzle tra cuu ten cot theo `name` field trong
 * column builder, day la thong le khop DB tuyet doi.
 *
 * API Drizzle 1.0 RC (dang dung): namespace import `* as t` de goi go-gan-gon.
 */
import { users, refreshTokens } from './tables/users.js';
import { phq9Assessments } from './tables/phq9.js';
import { alerts } from './tables/alerts.js';

export { users, refreshTokens, phq9Assessments, alerts };

/**
 * Schema object de truyen vao `drizzle({ client: pool, schema })` — can
 * thiet cho `db.query.users.findMany({ with: { ... } })` nested relations.
 * Pha 0 chua co relations: file `relations.ts` se them sau.
 */
export const schema = {
  users,
  refreshTokens,
  phq9Assessments,
  alerts,
} as const;

export type Schema = typeof schema;
