import {
  mssqlTable,
  nvarchar,
  datetime2,
  primaryKey,
  foreignKey,
  uniqueIndex,
  varbinary,
  int,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { therapySessions, enrollments } from './treatment.js';
import { chatThreads } from './chat.js';

export const sessionRooms = mssqlTable(
  'session_rooms',
  {
    id: nvarchar({ length: 64 }).notNull(),
    therapySessionId: nvarchar('therapy_session_id', { length: 64 }).notNull(),
    enrollmentId: nvarchar('enrollment_id', { length: 64 }),
    chatThreadId: nvarchar('chat_thread_id', { length: 64 }).notNull(),
    closedAt: datetime2('closed_at', { mode: 'string', precision: 7 }),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.id], name: 'PK_session_rooms' }),
    uniqueIndex('UQ_session_rooms_appointment').on(t.therapySessionId),
    uniqueIndex('UQ_session_rooms_thread').on(t.chatThreadId),
    foreignKey({
      columns: [t.therapySessionId],
      foreignColumns: [therapySessions.id],
      name: 'FK_room_appointment',
    }),
    foreignKey({
      columns: [t.chatThreadId],
      foreignColumns: [chatThreads.id],
      name: 'FK_room_thread',
    }),
    foreignKey({
      columns: [t.enrollmentId],
      foreignColumns: [enrollments.id],
      name: 'FK_room_enrollment',
    }),
  ],
);

export const sessionCalls = mssqlTable(
  'session_calls',
  {
    id: nvarchar({ length: 64 }).notNull(),
    roomId: nvarchar('room_id', { length: 64 }).notNull(),
    startedAt: datetime2('started_at', { mode: 'string', precision: 7 }).notNull(),
    endedAt: datetime2('ended_at', { mode: 'string', precision: 7 }),
  },
  (t) => [
    primaryKey({ columns: [t.id], name: 'PK_session_calls' }),
    foreignKey({ columns: [t.roomId], foreignColumns: [sessionRooms.id], name: 'FK_call_room' }),
  ],
);

export const sessionRecordings = mssqlTable(
  'session_recordings',
  {
    id: nvarchar({ length: 64 }).notNull(),
    roomId: nvarchar('room_id', { length: 64 }).notNull(),
    callId: nvarchar('call_id', { length: 64 }).notNull(),
    uploadedBy: nvarchar('uploaded_by', { length: 64 }).notNull(),
    mime: nvarchar({ length: 64 }).notNull(),
    audio: varbinary({ length: 'max' }).notNull(),
    durationSeconds: int('duration_seconds').notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.id], name: 'PK_session_recordings' }),
    foreignKey({
      columns: [t.roomId],
      foreignColumns: [sessionRooms.id],
      name: 'FK_recording_room',
    }),
  ],
);
