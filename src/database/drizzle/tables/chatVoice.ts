import {
  mssqlTable,
  nvarchar,
  varbinary,
  datetime2,
  primaryKey,
  foreignKey,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { chatThreads } from './chat.js';

export const chatVoiceFiles = mssqlTable(
  'chat_voice_files',
  {
    id: nvarchar({ length: 64 }).notNull(),
    threadId: nvarchar('thread_id', { length: 64 }).notNull(),
    ownerId: nvarchar('owner_id', { length: 64 }).notNull(),
    mime: nvarchar({ length: 128 }).notNull(),
    content: varbinary({ length: 'max' }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_chat_voice_files' }),
    foreignKey({
      columns: [table.threadId],
      foreignColumns: [chatThreads.id],
      name: 'FK_chat_voice_thread',
    }).onDelete('cascade'),
  ],
);
