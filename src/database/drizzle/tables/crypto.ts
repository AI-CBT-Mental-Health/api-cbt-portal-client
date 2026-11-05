/**
 * Crypto — schema Drizzle (domain `crypto`).
 *
 * Bảng khoá E2E dùng chung cho **cả client và bác sĩ** (trước đây chỉ có
 * `counselor_keys` trong domain `identity`).
 *
 * Vì sao cần bảng riêng:
 * - `counselor_keys` còn ràng buộc `counselor_id` → users và unique index
 *   không lọc `deleted_at`, nên xoay khoá là đụng unique constraint.
 * - `user_e2e_keys` dùng `user_id` chung cho mọi vai trò, unique index
 *   **lọc theo `deleted_at IS NULL`** ⇒ xoay khoá (soft-delete row cũ) vẫn
 *   hợp lệ.
 *
 * Nguồn: migration `20261105150000_user_e2e_keys`.
 */

import {
  mssqlTable,
  nvarchar,
  datetime2,
  varbinary,
  primaryKey,
  foreignKey,
  index,
  uniqueIndex,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const userE2eKeys = mssqlTable(
  'user_e2e_keys',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    /** Chủ sở hữu khoá — client hoặc therapist (cả hai đều dùng chung bảng). */
    userId: nvarchar('user_id', { length: 64 }).notNull(),
    /** X25519 public key (32 bytes) — dùng để mã hoá tin nhắn. */
    publicKey: varbinary('public_key', { length: 32 }).notNull(),
    /** Ed25519 public key (32 bytes) — dùng để ký envelope. */
    signingPublicKey: varbinary('signing_public_key', { length: 32 }).notNull(),
    keyCreation: datetime2('key_creation', { mode: 'string', precision: 7 }).notNull(),
    /** SHA256(BIP39 mnemonic) — dùng verify recovery. */
    recoveryHash: varbinary('recovery_hash', { length: 32 }).notNull(),
    rotatedAt: datetime2('rotated_at', { mode: 'string', precision: 7 }),
    rotationReason: nvarchar('rotation_reason', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_1f0d6a4c8b7e5d3a2c9b0e4f1a6d' }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'FK_3c7b9e5d1a2f4c6b8d0e3f5a7b9c',
    }),
    /**
     * Unique index lọc theo `deleted_at IS NULL` ⇒ mỗi user chỉ có MỘT key
     * active, nhưng xoay khoá (soft-delete row cũ) vẫn hợp lệ.
     */
    uniqueIndex('UX_user_e2e_keys_user_active')
      .on(table.userId)
      .where(sql`[deleted_at] IS NULL`),
    index('IDX_user_e2e_keys_user').on(table.userId),
  ],
);
