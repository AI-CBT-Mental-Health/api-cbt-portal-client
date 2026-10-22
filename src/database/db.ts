/**
 * Seam DI cho Drizzle ORM — điểm vào DUY NHẤT cho code đã migrate.
 *
 * ## Vì sao có file này
 *
 * Theo plan `migrate-typeorm-to-drizzle`, `DataSource` (TypeORM) được
 * thread xuyên suốt app:
 *
 * ```
 * server.ts → app.ts → routes/index.ts → 48 router/service
 * ```
 *
 * Chiến lược migrate là **đổi kiểu tham số tại chỗ**, không đổi vị trí:
 * module đã migrate nhận `Db` (kiểu Drizzle), module chưa migrate vẫn
 * nhận `DataSource`. Nhờ vậy từng pha đều build + chạy được, không cần
 * "big bang".
 *
 * Vì vậy ta gom toàn bộ API Drizzle vào 1 module (`src/database/drizzle/`)
 * và expose lại qua file này — code nghiệp vụ chỉ import từ
 * `../../database/db.js`, KHÔNG import thẳng vào `drizzle/`.
 *
 * ## Quan hệ với `src/database/database.ts` (TypeORM)
 *
 * Hai file này là hai client **song song**, cùng trỏ tới một DB:
 *
 * | File | Client | Dùng cho |
 * | ---- | ------ | -------- |
 * | `db.ts` (file này) | Drizzle | Module đã migrate |
 * | `database.ts` | TypeORM | Module chưa migrate (Pha 2–5) |
 *
 * Pha 5 sẽ xoá `database.ts` + `data-source.ts` + `entities/` + `typeorm`
 * khỏi deps.
 */
export {
  getDb,
  getDbSync,
  createDb,
  withTx,
  closeDb,
  pingDb,
  type Db,
  type IsolationLevel,
} from './drizzle/index.js';

export {
  schema,
  relations,
  type Schema,
  type Relations,
} from './drizzle/index.js';
