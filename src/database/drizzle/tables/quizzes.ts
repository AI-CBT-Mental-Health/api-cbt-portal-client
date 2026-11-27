/**
 * Quiz — schema Drizzle (domain `quizzes`).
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
  int,
  ntext,
  bit,
  primaryKey,
  foreignKey,
  index,
  check,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const quizzes = mssqlTable(
  'quizzes',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    title: nvarchar({ length: 500 }).notNull(),
    description: nvarchar({ length: 2000 }),
    passingScore: int('passing_score').default(70).notNull(),
    showFeedback: nvarchar('show_feedback', { length: 20 }).default('after-submit').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_b24f0f7662cf6b3a0e7dba0a1b4' }),
    check('CK_qz_pass', sql`([passing_score]>=(0) AND [passing_score]<=(100))`),
  ],
);

export const quizQuestions = mssqlTable(
  'quiz_questions',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    quizId: nvarchar('quiz_id', { length: 64 }),
    type: nvarchar({ length: 16 }).notNull(),
    prompt: nvarchar({ length: 2000 }).notNull(),
    points: int().default(1).notNull(),
    explanation: nvarchar({ length: 4000 }),
    topic: nvarchar({ length: 100 }),
    scope: nvarchar({ length: 64 }).default('global').notNull(),
    payload: ntext(),
    createdBy: nvarchar('created_by', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_ec0447fd30d9f5c182e7653bfd3' }),
    foreignKey({
      columns: [table.quizId],
      foreignColumns: [quizzes.id],
      name: 'FK_14c6d2b8f5be0bdb406a3895bb4',
    }).onDelete('cascade'),
    index('IDX_14c6d2b8f5be0bdb406a3895bb').on(table.quizId),
    index('IDX_69341ce7e6ca607682440e722f').on(table.type),
    check(
      'CK_qqp_type',
      sql`([type]='wheel' OR [type]='memory' OR [type]='video' OR [type]='audio' OR [type]='likert' OR [type]='hotspot' OR [type]='flashcard' OR [type]='wordbank' OR [type]='ordering' OR [type]='fillblank' OR [type]='matching' OR [type]='truefalse' OR [type]='multi' OR [type]='mcq')`,
    ),
  ],
);

export const quizAssignments = mssqlTable(
  'quiz_assignments',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    therapistId: nvarchar('therapist_id', { length: 64 }),
    clientId: nvarchar('client_id', { length: 64 }).notNull(),
    clientName: nvarchar('client_name', { length: 255 }),
    courseId: nvarchar('course_id', { length: 64 }),
    sessionId: int('session_id'),
    quizId: nvarchar('quiz_id', { length: 64 }).notNull(),
    dueDate: datetime2('due_date', { mode: 'string', precision: 7 }),
    allowLateSubmission: bit('allow_late_submission').default(true).notNull(),
    status: nvarchar({ length: 20 }).default('assigned').notNull(),
    score: int(),
    maxScore: int('max_score'),
    completedAt: datetime2('completed_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_568d92e1e614b1fb9f4a90972db' }),
    foreignKey({
      columns: [table.quizId],
      foreignColumns: [quizzes.id],
      name: 'FK_5bf38b06a8df059f2d158a966c8',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_669c357645d525d49a04d28e82e',
    }).onDelete('cascade'),
    index('IDX_758cdb802f1dd7cc80669d3aee').on(table.clientId, table.status),
    check(
      'CK_qa_status',
      sql`([status]='completed' OR [status]='in_progress' OR [status]='assigned')`,
    ),
  ],
);

export const quizAttempts = mssqlTable(
  'quiz_attempts',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    assignmentId: nvarchar('assignment_id', { length: 64 }).notNull(),
    startedAt: datetime2('started_at', { mode: 'string', precision: 7 }),
    submittedAt: datetime2('submitted_at', { mode: 'string', precision: 7 }),
    score: int(),
    maxScore: int('max_score'),
    passed: bit().default(false).notNull(),
    responses: ntext(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_a84a93fb092359516dc5b325b90' }),
    foreignKey({
      columns: [table.assignmentId],
      foreignColumns: [quizAssignments.id],
      name: 'FK_bbe77e285567c54922939069106',
    }).onDelete('cascade'),
    index('IDX_bbe77e285567c5492293906910').on(table.assignmentId),
  ],
);
