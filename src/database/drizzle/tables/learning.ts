import {
  mssqlTable,
  nvarchar,
  ntext,
  varbinary,
  primaryKey,
  datetime2,
  int,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';

export const learningProgress = mssqlTable(
  'learning_progress',
  {
    clientId: nvarchar('client_id', { length: 64 }).notNull(),
    courseId: nvarchar('course_id', { length: 64 }).notNull(),
    sessionNumber: int('session_number').notNull(),
    materialId: nvarchar('material_id', { length: 500 }).notNull(),
    position: int().default(0).notNull(),
    viewed: int().default(0).notNull(),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.courseId, t.sessionNumber, t.materialId] })],
);

export const exerciseFiles = mssqlTable('exercise_files', {
  id: nvarchar({ length: 64 }).primaryKey(),
  exerciseId: nvarchar('exercise_id', { length: 64 }).notNull(),
  ownerId: nvarchar('owner_id', { length: 64 }).notNull(),
  name: nvarchar({ length: 255 }).notNull(),
  mime: nvarchar({ length: 150 }).notNull(),
  size: int().notNull(),
  content: varbinary({ length: 'max' }).notNull(),
  createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
    .default(sql`sysutcdatetime()`)
    .notNull(),
});

export const exerciseVersions = mssqlTable('exercise_versions', {
  id: nvarchar({ length: 64 }).primaryKey(),
  exerciseId: nvarchar('exercise_id', { length: 64 }).notNull(),
  version: int().notNull(),
  answer: ntext().notNull(),
  review: ntext(),
  submittedAt: datetime2('submitted_at', { mode: 'string', precision: 7 })
    .default(sql`sysutcdatetime()`)
    .notNull(),
});

export const exerciseRubrics = mssqlTable('exercise_rubrics', {
  exerciseId: nvarchar('exercise_id', { length: 64 }).primaryKey(),
  criteria: ntext().notNull(),
});
