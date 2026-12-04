/**
 * Treatment & Curriculum — schema Drizzle (domain `treatment`).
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
  ntext,
  bit,
  primaryKey,
  foreignKey,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const treatmentCurricula = mssqlTable(
  'treatment_curricula',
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
    shortTitle: nvarchar('short_title', { length: 255 }),
    summary: nvarchar({ length: 4000 }),
    targetSpecialty: ntext('target_specialty'),
    minSeverity: nvarchar('min_severity', { length: 32 }).default('mild').notNull(),
    maxSeverity: nvarchar('max_severity', { length: 32 }).default('severe').notNull(),
    populationSuitability: ntext('population_suitability'),
    sessionCount: int('session_count').default(1).notNull(),
    sessionDurationMin: int('session_duration_min').default(50).notNull(),
    format: nvarchar({ length: 32 }).default('video').notNull(),
    techniques: ntext(),
    source: nvarchar({ length: 500 }),
    templateId: nvarchar('template_id', { length: 64 }),
    authorCounselorId: nvarchar('author_counselor_id', { length: 64 }),
    /**
     * `global` — kho chung do admin soạn, bác sĩ chỉ xem và sao chép.
     * `personal` — kho riêng của bác sĩ, sửa/xoá được.
     *
     * Đây là cách project gộp "template chung" và "chương trình giảng dạy của tôi" vào
     * một bảng, thay vì tách `curriculum_templates` (kiểu marketing) khỏi
     * `treatment_curricula`.
     */
    scope: nvarchar({ length: 16 }).default('global').notNull(),
    /**
     * `true` — chương trình giảng dạy "landing" (marketing): hiển thị ở tab Chương trình
     * trị liệu trên trang chủ, có giá / ảnh bìa / kết quả đạt được.
     *
     * `false` — chương trình giảng dạy lâm sàng (treatment outline) dùng cho bệnh nhân.
     *
     * Cột này thay cho bảng `courses` marketing đã bị gộp (Phase E).
     */
    isListing: bit('is_listing').default(false).notNull(),
    /* ── Cột marketing (gộp từ bảng `courses`, Phase E) ──────────────── */

    /** Phụ đề hiển thị trên thẻ landing. */
    subtitle: nvarchar({ length: 500 }),
    /** Ảnh bìa chương trình giảng dạy (URL CDN). */
    image: nvarchar({ length: 500 }),
    /** Public ID Cloudinary của ảnh bìa. */
    imagePublicId: nvarchar('image_public_id', { length: 200 }),
    /** Giá (VND). 0 = miễn phí. */
    price: int().default(0).notNull(),
    /** Nhãn giá hiển thị, vd "1.200.000đ". */
    priceLabel: nvarchar('price_label', { length: 100 }),
    /** Giá gạch ngang (giá trước khi giảm). */
    originalPrice: nvarchar('original_price', { length: 100 }),
    /** Danh mục hiển thị, vd "Trầm cảm". */
    category: nvarchar({ length: 100 }),
    /** Trình độ, vd "Cơ bản". */
    level: nvarchar({ length: 100 }),
    /** Nhãn thời lượng hiển thị, vd "8 tuần". */
    durationLabel: nvarchar('duration_label', { length: 100 }),
    /** Kết quả đạt được — JSON array string. */
    outcomes: ntext(),
    scheduleNote: nvarchar('schedule_note', { length: 1000 }),
    recommendations: ntext(),
    testimonials: ntext(),
    facilitatorName: nvarchar('facilitator_name', { length: 200 }),
    facilitatorBio: nvarchar('facilitator_bio', { length: 2000 }),
    /** Có cấp chứng chỉ hay không. */
    certificate: bit().default(false).notNull(),
    /** Chương trình giảng dạy nổi bật trên landing. */
    featured: bit().default(false).notNull(),
    /** Bác sĩ phụ trách chương trình landing (không phải tác giả curriculum). */
    marketingCounselorId: nvarchar('marketing_counselor_id', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_0ba862e6c1be1b82fce48451336' }),
    foreignKey({
      columns: [table.authorCounselorId],
      foreignColumns: [users.id],
      name: 'FK_44c9e6b1508f99db43cf6dfd4a3',
    }).onDelete('set null'),
    /**
     * Cố ý KHÔNG khai FK cho `templateId`: tự tham chiếu trong chính bảng này
     * làm TypeScript suy ra vòng kiểu (`treatmentCurricula` referenced in its own
     * initializer). Quan hệ "bản sao này clone từ template nào" được service
     * kiểm tra khi đọc, và `DELETE` template để lại bản sao đứng vẫn đúng ý.
     */
    /** Lọc kho chung / kho riêng — truy vấn nóng của trang quản lý bài giảng. */
    index('IDX_tc_scope').on(table.scope, table.authorCounselorId),
    check('CK_tc_scope', sql`([scope]='global' OR [scope]='personal')`),
    check('CK_tc_price', sql`([price]>=(0))`),
  ],
);

export const curriculumSessions = mssqlTable(
  'curriculum_sessions',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    curriculumId: nvarchar('curriculum_id', { length: 64 }).notNull(),
    number: int().notNull(),
    title: nvarchar({ length: 500 }).notNull(),
    durationMin: int('duration_min'),
    objectives: ntext(),
    agenda: ntext(),
    moduleIds: ntext('module_ids'),
    /** Giáo án soạn trực tiếp — HTML từ TipTap (FE sanitize khi render). */
    lessonPlan: ntext('lesson_plan'),
    /** Tài liệu đính kèm — JSON array `{ url, name, mime, size, publicId }`. */
    materials: ntext(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_ecfb3f98e15ec836846ea9a32aa' }),
    foreignKey({
      columns: [table.curriculumId],
      foreignColumns: [treatmentCurricula.id],
      name: 'FK_7d0a2d32dc8d83d485101082e61',
    }),
    index('IDX_59a266e59b36eac27277d2da01').on(table.curriculumId, table.number),
  ],
);

/**
 * Lịch "học lại bài cũ" — một thẻ FSRS cho mỗi cặp (client, buổi học).
 *
 * `card` là JSON thẻ `ts-fsrs` (xem `modules/treatment/domain/sessionReview.ts`).
 * `dueAt` / `lastReviewAt` tách thành cột để truy vấn "đến hạn ôn" không phải
 * parse JSON.
 */
export const sessionReviews = mssqlTable(
  'session_reviews',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    clientId: nvarchar('client_id', { length: 64 }).notNull(),
    curriculumId: nvarchar('curriculum_id', { length: 64 }).notNull(),
    sessionNumber: int('session_number').notNull(),
    card: ntext().notNull(),
    dueAt: datetime2('due_at', { mode: 'string', precision: 7 }).notNull(),
    lastReviewAt: datetime2('last_review_at', { mode: 'string', precision: 7 }),
    reps: int().default(0).notNull(),
    lapses: int().default(0).notNull(),
    lastGrade: nvarchar('last_grade', { length: 8 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_session_reviews' }),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_session_reviews_client',
    }),
    foreignKey({
      columns: [table.curriculumId],
      foreignColumns: [treatmentCurricula.id],
      name: 'FK_session_reviews_curriculum',
    }),
    uniqueIndex('UQ_session_reviews_client_session').on(
      table.clientId,
      table.curriculumId,
      table.sessionNumber,
    ),
    index('IDX_session_reviews_due').on(table.clientId, table.dueAt),
    check(
      'CK_sr_grade',
      sql`([last_grade] IS NULL OR [last_grade]='again' OR [last_grade]='hard' OR [last_grade]='good' OR [last_grade]='easy')`,
    ),
  ],
);

export const enrollments = mssqlTable(
  'enrollments',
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
    curriculumId: nvarchar('curriculum_id', { length: 64 }).notNull(),
    counselorId: nvarchar('counselor_id', { length: 64 }),
    status: nvarchar({ length: 20 }).default('active').notNull(),
    progress: int().default(0).notNull(),
    startedAt: datetime2('started_at', { mode: 'string', precision: 7 }),
    /**
     * Lý do khách hàng hủy chương trình (bắt buộc khi hủy).
     *
     * NULL = chưa bị hủy. Giữ lại sau khi hủy để tham vấn viên và giám sát
     * viên đọc được lý do — không xóa ghi danh.
     */
    reviewRating: int('review_rating'),
    reviewComment: nvarchar('review_comment', { length: 2000 }),
    reviewedAt: datetime2('reviewed_at', { mode: 'string', precision: 7 }),
    cancellationReason: nvarchar('cancellation_reason', { length: 2000 }),
    /** Thời điểm hủy (ISO). */
    cancelledAt: datetime2('cancelled_at', { mode: 'string', precision: 7 }),
    /** Người thực hiện hủy — hiện chỉ khách hàng. */
    cancelledBy: nvarchar('cancelled_by', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_7c0f752f9fb68bf6ed7367ab00f' }),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_67b2a2f1194cf05c66ef10a9cf1',
    }),
    index('IDX_852d1e1af545a4ecad4c7961f5').on(table.clientId, table.curriculumId),
    check('CK_en_progress', sql`([progress]>=(0) AND [progress]<=(100))`),
    check(
      'CK_en_status',
      sql`([status]='pending' OR [status]='dropped' OR [status]='paused' OR [status]='completed' OR [status]='active')`,
    ),
  ],
);

export const recurringRules = mssqlTable(
  'recurring_rules',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    frequency: nvarchar({ length: 20 }).default('weekly').notNull(),
    interval: int().default(1).notNull(),
    byDay: ntext('by_day'),
    timeOfDay: nvarchar('time_of_day', { length: 5 }),
    startDate: date('start_date', { mode: 'string' }),
    endDate: date('end_date', { mode: 'string' }),
    count: int(),
    exceptions: ntext(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_22942a1b99033aea3a8bc8f9e8d' }),
    check(
      'CK_rr_freq',
      sql`([frequency]='monthly' OR [frequency]='weekly' OR [frequency]='daily')`,
    ),
  ],
);

export const therapySessions = mssqlTable(
  'therapy_sessions',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    clientId: nvarchar('client_id', { length: 64 }),
    clientName: nvarchar('client_name', { length: 255 }),
    counselorId: nvarchar('counselor_id', { length: 64 }),
    courseId: nvarchar('course_id', { length: 64 }),
    sessionNumber: int('session_number'),
    moduleIds: ntext('module_ids'),
    title: nvarchar({ length: 500 }),
    scheduledAt: datetime2('scheduled_at', { mode: 'string', precision: 7 }),
    durationMin: int('duration_min').default(50).notNull(),
    status: nvarchar({ length: 20 }).default('scheduled').notNull(),
    type: nvarchar({ length: 20 }).default('video').notNull(),
    videoUrl: nvarchar('video_url', { length: 500 }),
    notes: nvarchar({ length: 4000 }),
    recurringRuleId: nvarchar('recurring_rule_id', { length: 64 }),
    completedBy: nvarchar('completed_by', { length: 64 }),
    completedAt: datetime2('completed_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_6fe6d9add6f1790d13c7946d1cf' }),
    foreignKey({
      columns: [table.counselorId],
      foreignColumns: [users.id],
      name: 'FK_57d40e1449fb7cbc1e5d824cee4',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.recurringRuleId],
      foreignColumns: [recurringRules.id],
      name: 'FK_a2faed24d7631f722274f5ab71a',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_becf2518ca45977a271bd404939',
    }),
    index('IDX_5f1a9d1eee2684a8ef21db86da').on(table.counselorId, table.scheduledAt),
    index('IDX_cdca1e106137b52f8a3fd93bdd').on(table.clientId, table.scheduledAt),
    check(
      'CK_ts_status',
      sql`([status]='no-show' OR [status]='cancelled' OR [status]='completed' OR [status]='in_progress' OR [status]='scheduled' OR [status]='proposed')`,
    ),
  ],
);

export const maintenancePlans = mssqlTable(
  'maintenance_plans',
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
    relapsePrevention: ntext('relapse_prevention'),
    followUpIntervals: ntext('follow_up_intervals'),
    selfManagement: ntext('self_management'),
    endDate: date('end_date', { mode: 'string' }),
    totalActiveSessions: int('total_active_sessions').default(0).notNull(),
    createdBy: nvarchar('created_by', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_bc2a330993cedb65505a154ac5d' }),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_130f85ae9ff17b9e128a596847d',
    }),
    index('IDX_130f85ae9ff17b9e128a596847').on(table.clientId),
  ],
);
