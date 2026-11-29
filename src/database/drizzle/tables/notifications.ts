/**
 * Notification — schema Drizzle (domain `notifications`).
 *
 * SINH TỰ ĐỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */

import {
  mssqlTable,
  nvarchar,
  datetime2,
  bit,
  primaryKey,
  foreignKey,
  index,
  uniqueIndex,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const notificationLogs = mssqlTable(
  'notification_logs',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    readAt: datetime2('read_at', { mode: 'string', precision: 7 }),
    userId: nvarchar('user_id', { length: 64 }).notNull(),
    eventType: nvarchar('event_type', { length: 64 }).notNull(),
    context: nvarchar('context', { length: 4000 }),
    channel: nvarchar({ length: 16 }).notNull(),
    status: nvarchar({ length: 16 }).default('queued').notNull(),
    providerId: nvarchar('provider_id', { length: 256 }),
    errorMessage: nvarchar('error_message', { length: 1000 }),
    sentAt: datetime2('sent_at', { mode: 'string', precision: 7 }),
    deliveredAt: datetime2('delivered_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_19c524e644cdeaebfcffc284871' }),
    index('IDX_6c7749cf9bbb4bb779f8ddc6fd').on(table.userId, table.createdAt),
    index('IDX_7f67dd7e3279b40d94f4d29001').on(table.eventType, table.channel, table.status),
  ],
);

export const notificationPreferences = mssqlTable(
  'notification_preferences',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    userId: nvarchar('user_id', { length: 64 }).notNull(),
    emailEnabled: bit('email_enabled').default(true).notNull(),
    smsEnabled: bit('sms_enabled').default(true).notNull(),
    webPushEnabled: bit('web_push_enabled').default(true).notNull(),
    inAppEnabled: bit('in_app_enabled').default(true).notNull(),
    phoneNumber: nvarchar('phone_number', { length: 20 }),
    phoneVerifiedAt: datetime2('phone_verified_at', { mode: 'string', precision: 7 }),
    quietHoursStart: nvarchar('quiet_hours_start', { length: 5 }),
    quietHoursEnd: nvarchar('quiet_hours_end', { length: 5 }),
    webPushSubscription: nvarchar('web_push_subscription', { length: 4000 }),
    locale: nvarchar({ length: 8 }).default('vi').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_e94e2b543f2f218ee68e4f4fad2' }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'FK_64c90edc7310c6be7c10c96f675',
    }),
    uniqueIndex('REL_64c90edc7310c6be7c10c96f67')
      .on(table.userId)
      .where(sql`([user_id] IS NOT NULL)`),
    uniqueIndex('UX_notification_preferences_user_id').on(table.userId),
  ],
);
