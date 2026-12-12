/**
 * Identity & Access — schema Drizzle (domain `identity`).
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
  decimal,
  varbinary,
  primaryKey,
  foreignKey,
  index,
  uniqueIndex,
  unique,
  check,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';

export const users = mssqlTable(
  'users',
  {
    id: nvarchar({ length: 64 }).notNull(),
    legacyUserId: nvarchar('legacy_user_id', { length: 64 }),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    email: nvarchar({ length: 255 }).notNull(),
    passwordHash: nvarchar('password_hash', { length: 255 }).notNull(),
    fullName: nvarchar('full_name', { length: 255 }).notNull(),
    /**
     * Biệt danh do người dùng tự chọn.
     *
     * BẮT BUỘC (NOT NULL) — mọi tài khoản client | therapist | supervisor |
     * admin đều phải có biệt danh ngay khi tạo. Tên pháp lý KHÔNG bao giờ
     * hiển thị cho bên đối diện; biệt danh là tên hiển thị duy nhất.
     */
    nickname: nvarchar({ length: 100 }).notNull(),
    identityConfirmedAt: datetime2('identity_confirmed_at', { mode: 'string', precision: 7 }),
    nicknameChangedAt: datetime2('nickname_changed_at', { mode: 'string', precision: 7 }),
    uniqueCodeChangedAt: datetime2('unique_code_changed_at', { mode: 'string', precision: 7 }),
    /**
     * Mã định danh toàn cục, kiểu handle TikTok (`@onoais`).
     *
     * Biệt danh CÓ THỂ trùng (hai người đều tên "Bông"), nên cần mã riêng để
     * phân biệt. Mã này UNIQUE toàn hệ thống — mọi vai trò dùng chung một
     * không gian, không tách client/therapist — và KHÔNG chứa PII.
     */
    uniqueCode: nvarchar('unique_code', { length: 32 }).notNull(),
    phone: nvarchar({ length: 20 }),
    avatar: nvarchar({ length: 500 }),
    imagePublicId: nvarchar('image_public_id', { length: 200 }),
    role: nvarchar({ length: 20 }).notNull(),
    status: nvarchar({ length: 20 }).default('active').notNull(),
    failedLoginAttempts: int('failed_login_attempts').default(0).notNull(),
    lockedUntil: datetime2('locked_until', { mode: 'string', precision: 7 }),
    lastLoginAt: datetime2('last_login_at', { mode: 'string', precision: 7 }),
    joinedAt: datetime2('joined_at', { mode: 'string', precision: 7 }),
    /**
     * Thời điểm user chấp nhận công bố giám sát/escrow (mảng E2E).
     *
     * NULL = chưa chấp nhận → FE hiện màn hình công bố trước lần chat
     * mã hoá đầu-cuối đầu tiên. Chấp nhận 1 lần → không hiện lại.
     */
    escrowDisclosureAcceptedAt: datetime2('escrow_disclosure_accepted_at', {
      mode: 'string',
      precision: 7,
    }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_a3ffb1c0c8416b9fc6f907b7433' }),
    uniqueIndex('IDX_97672ac88f789774dd47f7c8be').on(table.email),
    unique('UQ_97672ac88f789774dd47f7c8be3').on(table.email),
    uniqueIndex('IDX_users_unique_code').on(table.uniqueCode),
    unique('UQ_users_unique_code').on(table.uniqueCode),
    check(
      'CK_users_role',
      sql`([role]='admin' OR [role]='supervisor' OR [role]='therapist' OR [role]='client')`,
    ),
    check('CK_users_status', sql`([status]='locked' OR [status]='inactive' OR [status]='active')`),
  ],
);

export const refreshTokens = mssqlTable(
  'refresh_tokens',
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
    tokenHash: nvarchar('token_hash', { length: 128 }).notNull(),
    expiresAt: datetime2('expires_at', { mode: 'string', precision: 7 }).notNull(),
    revokedAt: datetime2('revoked_at', { mode: 'string', precision: 7 }),
    userAgent: nvarchar('user_agent', { length: 500 }),
    ipAddress: nvarchar('ip_address', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_7d8bee0204106019488c4c50ffa' }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'FK_3ddc983c5f7bcf132fd8732c3f4',
    }).onDelete('cascade'),
    index('IDX_3ddc983c5f7bcf132fd8732c3f').on(table.userId),
    uniqueIndex('IDX_a7838d2ba25be1342091b6695f').on(table.tokenHash),
    unique('UQ_a7838d2ba25be1342091b6695f1').on(table.tokenHash),
  ],
);

export const adminProfiles = mssqlTable(
  'admin_profiles',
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
    department: nvarchar({ length: 255 }),
    note: nvarchar({ length: 1000 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_89c52edc2b9c2178f1acd127f3a' }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'FK_a3d9676173d45095f26252902b1',
    }),
    uniqueIndex('REL_a3d9676173d45095f26252902b')
      .on(table.userId)
      .where(sql`([user_id] IS NOT NULL)`),
    unique('UQ_a3d9676173d45095f26252902b1').on(table.userId),
  ],
);

export const counselorProfiles = mssqlTable(
  'counselor_profiles',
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
    title: nvarchar({ length: 255 }),
    specialty: ntext(),
    rating: decimal({ precision: 2, scale: 1, mode: 'number' }).default(0).notNull(),
    totalSessions: int('total_sessions').default(0).notNull(),
    pricePerSession: int('price_per_session').default(0).notNull(),
    experienceYears: int('experience_years').default(0).notNull(),
    bio: nvarchar({ length: 4000 }),
    approach: nvarchar({ length: 255 }),
    languages: ntext(),
    certifications: ntext(),
    nextAvailableAt: datetime2('next_available_at', { mode: 'string', precision: 7 }),
    education: ntext(),
    populationSuitability: ntext('population_suitability'),
    crisisCompetent: bit('crisis_competent').default(false).notNull(),
    maxSeverity: nvarchar('max_severity', { length: 32 }),
    treatmentModalities: ntext('treatment_modalities'),
    sessionFormats: ntext('session_formats'),
    location: nvarchar({ length: 255 }),
    responseTime: nvarchar('response_time', { length: 100 }),
    courseCount: int('course_count').default(0).notNull(),
    /**
     * Minh chứng bằng cấp / chứng chỉ dạng JSON array
     * (`[{ id, name, url, publicId, mime, size }]`).
     *
     * Tách khỏi `certifications` (danh sách TÊN chứng chỉ dạng chuỗi) vì đây
     * là tệp đính kèm có metadata riêng; trộn chung sẽ làm hỏng shape mà
     * `certifications` đang được đọc ở nhiều nơi.
     */
    credentialDocuments: ntext('credential_documents'),
    /**
     * Lịch rảnh hằng tuần dạng JSON array
     * (`[{ weekday: 0-6, startMinute: 0-1439, durationMin: 50 }]`, `weekday`
     * theo `Date.getDay()` nên 0 = Chủ nhật).
     *
     * Vì sao JSON chứ không phải bảng riêng: đây là cấu hình hồ sơ cỡ vài chục
     * dòng, đọc/ghi cùng lúc với phần còn lại của hồ sơ, không cần truy vấn
     * theo từng slot. Cùng lý do với `specialty`/`languages`.
     */
    weeklyAvailability: ntext('weekly_availability'),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_8bb35f9923ab6d90f982b399cd5' }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'FK_b9b371ffdc488d632a0f46f9f34',
    }),
    uniqueIndex('REL_b9b371ffdc488d632a0f46f9f3')
      .on(table.userId)
      .where(sql`([user_id] IS NOT NULL)`),
    unique('UQ_b9b371ffdc488d632a0f46f9f34').on(table.userId),
  ],
);

export const supervisorProfiles = mssqlTable(
  'supervisor_profiles',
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
    title: nvarchar({ length: 255 }),
    bio: nvarchar({ length: 2000 }),
    specialties: ntext(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_906182b01d855c8d73084009fb1' }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'FK_9645ff58ee9bdaf05817f850229',
    }),
    uniqueIndex('REL_9645ff58ee9bdaf05817f85022')
      .on(table.userId)
      .where(sql`([user_id] IS NOT NULL)`),
    unique('UQ_9645ff58ee9bdaf05817f850229').on(table.userId),
  ],
);

export const clientProfiles = mssqlTable(
  'client_profiles',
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
    age: int(),
    gender: nvarchar({ length: 20 }),
    occupation: nvarchar({ length: 255 }),
    status: nvarchar({ length: 20 }).default('active').notNull(),
    lastSessionAt: datetime2('last_session_at', { mode: 'string', precision: 7 }),
    totalSessions: int('total_sessions').default(0).notNull(),
    anonCode: nvarchar('anon_code', { length: 32 }).notNull(),
    assignedCounselorId: nvarchar('assigned_counselor_id', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_fc4acd4b04f4a0537e7213f8ddd' }),
    foreignKey({
      columns: [table.assignedCounselorId],
      foreignColumns: [users.id],
      name: 'FK_28e6f67959817af010ce27e73fa',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'FK_542bfcd136b7ef76af7e4edf1d7',
    }),
    uniqueIndex('REL_542bfcd136b7ef76af7e4edf1d')
      .on(table.userId)
      .where(sql`([user_id] IS NOT NULL)`),
    unique('UQ_32d8d3224fec89ec191c4617f8e').on(table.anonCode),
    unique('UQ_542bfcd136b7ef76af7e4edf1d7').on(table.userId),
  ],
);

/**
 * Bảng khoá E2E encryption của tham vấn viên.
 *
 * ⚠️ KHÔNG gộp với `counselor_approvals` — bảng duyệt hồ sơ đăng ký đã bị
 * thu hồi ở Phase D (`migration 20261024140000_drop_counselor_approvals`).
 * Trạng thái duyệt hiện nằm trên `connection_requests`
 * (`origin` / `reviewed_by` / `reviewed_at` / `review_note`).
 */
export const counselorKeys = mssqlTable(
  'counselor_keys',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    counselorId: nvarchar('counselor_id', { length: 64 }).notNull(),
    publicKey: varbinary('public_key', { length: 32 }).notNull(),
    signingPublicKey: varbinary('signing_public_key', { length: 32 }).notNull(),
    keyCreation: datetime2('key_creation', { mode: 'string', precision: 7 }).notNull(),
    recoveryHash: varbinary('recovery_hash', { length: 32 }).notNull(),
    rotatedAt: datetime2('rotated_at', { mode: 'string', precision: 7 }),
    rotationReason: nvarchar('rotation_reason', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_0ada16de31881513a54094c18c4' }),
    foreignKey({
      columns: [table.counselorId],
      foreignColumns: [users.id],
      name: 'FK_fe7f6ccdd60717b71349c8d3a27',
    }),
    uniqueIndex('REL_fe7f6ccdd60717b71349c8d3a2')
      .on(table.counselorId)
      .where(sql`([counselor_id] IS NOT NULL)`),
    // Index này đã được đổi tên trong migration `20261105150000_user_e2e_keys`
    // (xoay khoá cần unique lọc theo `deleted_at IS NULL`).
    uniqueIndex('UX_counselor_keys_counselor_active')
      .on(table.counselorId)
      .where(sql`([deleted_at] IS NULL)`),
  ],
);

export const supervisorCounselor = mssqlTable(
  'supervisor_counselor',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    supervisorId: nvarchar('supervisor_id', { length: 64 }).notNull(),
    counselorId: nvarchar('counselor_id', { length: 64 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_8fae667779419c1452b2a0cc1f1' }),
    foreignKey({
      columns: [table.counselorId],
      foreignColumns: [users.id],
      name: 'FK_5a1869832f9508bde1677167039',
    }),
    foreignKey({
      columns: [table.supervisorId],
      foreignColumns: [users.id],
      name: 'FK_9ed6615b2ed1723e58d1848ac58',
    }),
    uniqueIndex('IDX_a1f9c32a54e51539d195448600').on(table.supervisorId, table.counselorId),
  ],
);

export const connectionRequests = mssqlTable(
  'connection_requests',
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
    counselorId: nvarchar('counselor_id', { length: 64 }).notNull(),
    status: nvarchar({ length: 20 }).default('pending').notNull(),
    terminateReason: nvarchar('terminate_reason', { length: 500 }),
    terminatedBy: nvarchar('terminated_by', { length: 16 }),
    message: nvarchar({ length: 1000 }),
    proposedAt: datetime2('proposed_at', { mode: 'string', precision: 7 }),
    respondedAt: datetime2('responded_at', { mode: 'string', precision: 7 }),
    declineReason: nvarchar('decline_reason', { length: 500 }),
    sessionId: nvarchar('session_id', { length: 64 }),
    /**
     * Ai mở yêu cầu: `client` — client tự chọn từ danh sách matcher đề xuất;
     * `supervisor` — giám sát viên đề xuất bác sĩ thay sau khi không duyệt.
     */
    origin: nvarchar({ length: 16 }).default('client').notNull(),
    /** Giám sát viên đã xem yêu cầu này (NULL = chưa ai duyệt). */
    reviewedBy: nvarchar('reviewed_by', { length: 64 }),
    reviewedAt: datetime2('reviewed_at', { mode: 'string', precision: 7 }),
    /** Lý do từ chối / ghi chú kèm khi đề xuất bác sĩ khác. */
    reviewNote: nvarchar('review_note', { length: 1000 }),
    recommendationRunId: nvarchar('recommendation_run_id', { length: 64 }),
    intakeVersionId: nvarchar('intake_version_id', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_a10611f5c871549e66b94f9f252' }),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_35c13799082f34ac48e54d3195e',
    }),
    foreignKey({
      columns: [table.counselorId],
      foreignColumns: [users.id],
      name: 'FK_3eeaaf035a0536dbf1c04c293a3',
    }),
    foreignKey({
      columns: [table.reviewedBy],
      foreignColumns: [users.id],
      name: 'FK_cr_reviewed_by',
    }),
    index('IDX_ca20030a99d6e95fc1b96aac1b').on(table.counselorId, table.status),
    index('IDX_f420650c501cc750e5fe0f67a1').on(table.clientId, table.status),
    /**
     * Trạng thái đi theo luồng duyệt của supervisor, không phải luồng tự duyệt:
     * client chọn -> `pending` -> supervisor `approved` | `declined`, hoặc
     * `awaiting_client` khi đề xuất bác sĩ khác -> client đồng ý -> `approved`.
     * `accepted` giữ lại cho luồng legacy (bác sĩ tự nhận) — xem ConnectionRequestService.
     */
    check(
      'CK_cr_status',
      sql`([status]='pending' OR [status]='approved' OR [status]='awaiting_client' OR [status]='accepted' OR [status]='declined' OR [status]='cancelled' OR [status]='terminated')`,
    ),
    check('CK_cr_origin', sql`([origin]='client' OR [origin]='supervisor')`),
  ],
);
