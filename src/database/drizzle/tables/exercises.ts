/**
 * Bài tập CBT — schema Drizzle (domain `exercises`).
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
  date,
  int,
  bit,
  ntext,
  primaryKey,
  foreignKey,
  index,
  check,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const exercises = mssqlTable(
  'exercises',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    clientId: nvarchar('client_id', { length: 64 }).notNull(),
    counselorId: nvarchar('counselor_id', { length: 64 }),
    title: nvarchar({ length: 500 }).notNull(),
    description: nvarchar({ length: 2000 }),
    dueDate: date('due_date', { mode: 'string' }),
    allowLateSubmission: bit('allow_late_submission').default(true).notNull(),
    sessionId: nvarchar('session_id', { length: 64 }),
    status: nvarchar({ length: 20 }).default('assigned').notNull(),
    submittedAt: datetime2('submitted_at', { mode: 'string', precision: 7 }),
    answer: ntext(),
    materials: ntext(),
    /**
     * Ảnh chụp worksheet có cấu trúc tại thời điểm giao bài — JSON string.
     *
     * Vì sao cần: bài tập phải truy được về đúng worksheet trong giáo trình.
     * Khớp theo `title` là giòn (trùng tên / tham vấn viên sửa catalog), nên ta
     * lưu kèm schema + `handoutId` + `source` + `catalogVersion`. Bài nộp
     * validate theo snapshot này nên catalog sửa sau không làm hỏng bài đang
     * chạy. Xem `modules/exercises/domain/worksheetAssignment.ts`.
     */
    worksheetSnapshot: ntext('worksheet_snapshot'),
    gradeScore: int('grade_score'),
    gradeFeedback: nvarchar('grade_feedback', { length: 2000 }),
    gradedBy: nvarchar('graded_by', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_c4c46f5fa89a58ba7c2d894e3c3' }),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_cb5481099e23e7357260f930dcc',
    }),
    index('IDX_c4608b7182718a55bb2ca76fd2').on(table.clientId, table.status),
    check(
      'CK_ex_status',
      sql`([status]='revision_requested' OR [status]='graded' OR [status]='submitted' OR [status]='in_progress' OR [status]='assigned')`,
    ),
  ],
);
