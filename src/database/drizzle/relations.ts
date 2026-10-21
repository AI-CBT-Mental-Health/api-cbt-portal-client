/**
 * Drizzle relations — `db.query.<table>.findMany({ with: { ... } })`.
 *
 * Pha 0 chi tao skeleton. Pha 1+ se dien relations cho cac bang da
 * introspect xong (users <-> refreshTokens, users <-> clientProfile, ...).
 *
 * Drizzle 1.0 RC: `relations` import tu `drizzle-orm/_relations` (khong phai
 * `drizzle-orm`). Da co cach dung cu the.
 */
import { relations } from 'drizzle-orm/_relations';
import { users, refreshTokens } from './tables/users.js';

/**
 * users <-> refreshTokens: 1-n.
 * Moi user co nhieu refresh token; revoke mot token khong anh huong user.
 */
export const usersRelations = relations(users, ({ many }) => ({
  refreshTokens: many(refreshTokens),
}));

export const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
  user: one(users, {
    fields: [refreshTokens.userId],
    references: [users.id],
  }),
}));

/**
 * Import thanh schema de truyen vao `drizzle(pool, { schema })`.
 * Pha 1+ se them phq9AssessmentsRelations, alertsRelations...
 */
export const relationsList = [usersRelations, refreshTokensRelations] as const;
