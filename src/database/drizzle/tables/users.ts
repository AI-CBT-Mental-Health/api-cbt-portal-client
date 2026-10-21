/**
 * Bang `users` + `refresh_tokens` — phan Identity & Access.
 *
 * Schema viet tay theo entity TypeORM hien tai, KHONG chay `drizzle-kit pull`
 * vi buoc do can MSSQL container (anh em se chay khi container up).
 *
 * Mapping TypeScript -> SQL Server:
 * - `t.nvarchar('col', { length: n })` <-> `nvarchar(n)`
 * - `t.datetime2('col', { mode: 'date' })` <-> `datetime2`
 * - `t.bit('col', { mode: 'boolean' })` <-> `bit` (Bun, hy sinh type boolean)
 * - Khai bao PK la nvarchar(64) (prefix id cua project: c-001, t-001, ...).
 *
 * Drizzle 1.0 RC: namespace import `* as t` de tranh nho cac ten rieng le.
 */
import { sql } from 'drizzle-orm';
import * as t from 'drizzle-orm/mssql-core';

/**
 * `users` — Identity chinh cua he thong.
 *
 * Sinh id theo convention:
 * - admin: `a-001`, `a-002`
 * - supervisor: `sup-001`
 * - counselor: `t-001` (`t` = therapist, giu tu dien co)
 * - client: `c-001`
 *
 * Schema nay van dung nvarchar(64) cho PK de luu id prefix.
 */
export const users = t.mssqlTable(
  'users',
  {
    /** PK — bang nvarchar(64), khong identity. Frontend doi chieu ma nay. */
    id: t.nvarchar({ length: 64 }).primaryKey(),
    email: t.nvarchar({ length: 255 }).notNull(),
    passwordHash: t.nvarchar('password_hash', { length: 255 }).notNull(),
    fullName: t.nvarchar('full_name', { length: 255 }).notNull(),
    phone: t.nvarchar({ length: 20 }),
    avatar: t.nvarchar({ length: 500 }),
    /** Cloudinary publicId — NULL neu dung URL ngoai. */
    imagePublicId: t.nvarchar('image_public_id', { length: 200 }),
    /**
     * Role: 'admin' | 'supervisor' | 'counselor' | 'client'.
     * Drizzle khong co enum cua MSSQL — giu `nvarchar(20)` + CHECK constraint
     * (se them bang raw SQL trong file `sql/enum-checks.ts` o pha 1).
     */
    role: t.nvarchar({ length: 20 }).notNull(),
    /**
     * Status: 'active' | 'inactive' | 'locked'.
     * Tuong tu role, giu string + CHECK.
     */
    status: t.nvarchar({ length: 20 }).default('active').notNull(),
    failedLoginAttempts: t
      .int('failed_login_attempts')
      .default(0)
      .notNull(),
    lockedUntil: t.datetime2('locked_until'),
    lastLoginAt: t.datetime2('last_login_at'),
    joinedAt: t.datetime2('joined_at'),
    createdAt: t
      .datetime2('created_at')
      .default(sql`(getdate())`)
      .notNull(),
    updatedAt: t
      .datetime2('updated_at')
      .default(sql`(getdate())`)
      .notNull(),
    deletedAt: t.datetime2('deleted_at'),
  },
  (table) => [
    // Email unique toan cuc.
    t.uniqueIndex('users_email_unique').on(table.email),
    // Email + soft-delete la truy van pho bien -> them 1 composite index.
    t.index('users_role_status_idx').on(table.role, table.status),
    t.index('users_created_at_idx').on(table.createdAt),
  ],
);

/**
 * `refresh_tokens` — Token rotate theo Auth domain.
 *
 * `token_hash` la SHA-256 cua JWT (he thong KHONG luu plaintext).
 * Khi logout hoac rotate, set `revoked_at` (soft-revoke) de FK cascade tiep tuc audit.
 */
export const refreshTokens = t.mssqlTable(
  'refresh_tokens',
  {
    id: t.nvarchar({ length: 64 }).primaryKey(),
    userId: t.nvarchar('user_id', { length: 64 }).notNull(),
    /** SHA-256 cua token. */
    tokenHash: t.nvarchar('token_hash', { length: 128 }).notNull(),
    expiresAt: t.datetime2('expires_at').notNull(),
    revokedAt: t.datetime2('revoked_at'),
    userAgent: t.nvarchar('user_agent', { length: 500 }),
    ipAddress: t.nvarchar('ip_address', { length: 64 }),
    createdAt: t
      .datetime2('created_at')
      .default(sql`(getdate())`)
      .notNull(),
    updatedAt: t
      .datetime2('updated_at')
      .default(sql`(getdate())`)
      .notNull(),
    deletedAt: t.datetime2('deleted_at'),
  },
  (table) => [
    t.uniqueIndex('refresh_tokens_token_hash_unique').on(table.tokenHash),
    t.index('refresh_tokens_user_id_idx').on(table.userId),
  ],
);
