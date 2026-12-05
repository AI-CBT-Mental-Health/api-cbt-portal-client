/**
 * Registry CHECK constraint — source-of-truth duy nhất cho ràng buộc DB.
 *
 * ## Vì sao cần file này
 *
 * Migration `1700000000000-InitialSchema.ts` (đã bị xoá ở commit `649176a`)
 * từng khai báo 36 CHECK constraint trên 27 bảng. Khi viết lại migration,
 * các constraint đó bị rơi mất — DB hiện tại có **0 CHECK constraint** trong
 * `sys.check_constraints`, dù entity vẫn khai báo union type cho các cột
 * enum. Hệ quả: ghi `'khong-hop-le'` vào `users.role` vẫn được DB chấp nhận.
 *
 * Drizzle không đọc được CHECK constraint (`drizzle-kit pull` bỏ sót), và
 * `drizzle-kit generate` cũng không sinh lại từ schema TypeScript. Nên ta
 * giữ danh mục constraint ở đây — nơi duy nhất được:
 *   - `tests/unit/enum-constraints.test.ts` đọc để đối chiếu với entity
 *   - migration `RestoreEnumCheckConstraints` apply vào DB
 *   - `src/database/drizzle/enum-checks.ts` re-export cho tầng Drizzle
 *
 * ## Quy tắc bất biến
 *
 * 1. Tên constraint phải trùng với tên trong DB để `ALTER TABLE` idempotent
 *    (check trước khi add).
 * 2. Biểu thức CHECK viết bằng cú pháp SQL Server.
 * 3. `kind` cho biết đây là ràng buộc enum (tập giá trị rời rạc) hay ràng
 *    buộc miền giá trị (số trong khoảng). Test chỉ so enum với union type
 *    trong entity; miền số do entity khai báo bằng `@Min/@Max` nên không
 *    cần đối chiếu.
 */

/** Ràng buộc enum: cột chỉ nhận một trong các giá trị đã liệt kê. */
export type EnumCheck = {
  /** Tên bảng trong DB (schema `dbo`). */
  readonly table: string;
  /** Tên constraint trong DB — phải khớp để `ALTER TABLE` idempotent. */
  readonly constraint: string;
  /** Tên cột SQL. */
  readonly column: string;
  /** Tập giá trị hợp lệ. */
  readonly values: readonly string[];
  /**
   * Cột cho phép NULL. Khi `true`, biểu thức sinh ra là
   * `col IS NULL OR col IN (...)` để giữ đúng ngữ nghĩa constraint gốc.
   */
  readonly nullable?: boolean;
};

/** Ràng buộc miền số — biểu thức SQL Server dùng nguyên văn. */
export type RangeCheck = {
  readonly table: string;
  readonly constraint: string;
  /** Biểu thức SQL Server đầy đủ, dùng nguyên văn trong `ALTER TABLE`. */
  readonly expression: string;
};

/**
 * 28 ràng buộc enum — tập giá trị rời rạc.
 *
 * Đây là danh mục chuẩn cho entity: mỗi union type khai báo trong
 * `src/database/entities/` phải khớp đúng một dòng ở đây.
 */
export const ENUM_CHECKS: readonly EnumCheck[] = [
  {
    table: 'users',
    constraint: 'CK_users_role',
    column: 'role',
    values: ['client', 'therapist', 'supervisor', 'admin'],
  },
  {
    table: 'users',
    constraint: 'CK_users_status',
    column: 'status',
    values: ['active', 'inactive', 'locked'],
  },
  {
    table: 'client_profiles',
    constraint: 'CK_client_profiles_sev',
    column: 'severity',
    values: ['minimal', 'mild', 'moderate', 'moderately-severe', 'severe'],
    nullable: true,
  },
  {
    table: 'phq9_assessments',
    constraint: 'CK_phq9_sev',
    column: 'severity',
    values: ['minimal', 'mild', 'moderate', 'moderately-severe', 'severe'],
  },
  {
    table: 'alerts',
    constraint: 'CK_al_sev',
    column: 'severity',
    values: ['low', 'medium', 'high'],
  },
  {
    table: 'alerts',
    constraint: 'CK_al_status',
    column: 'status',
    values: ['pending', 'acknowledged', 'resolved', 'dismissed'],
  },
  {
    table: 'connection_requests',
    constraint: 'CK_cr_status',
    column: 'status',
    // `approved` — supervisor đã duyệt, sẵn sàng gán bác sĩ.
    // `awaiting_client` — supervisor đề xuất bác sĩ khác, chờ client đồng ý.
    values: [
      'pending',
      'approved',
      'awaiting_client',
      'accepted',
      'declined',
      'cancelled',
      'terminated',
    ],
  },
  {
    table: 'connection_requests',
    constraint: 'CK_cr_origin',
    column: 'origin',
    // Ai mở yêu cầu: client tự chọn, hay supervisor đề xuất thay.
    values: ['client', 'supervisor'],
  },
  {
    table: 'chat_threads',
    constraint: 'CK_chat_threads_kind',
    column: 'kind',
    // `care` — client <-> bác sĩ. `supervision` — client <-> giám sát viên.
    values: ['care', 'supervision'],
  },
  {
    table: 'chat_messages',
    constraint: 'CK_cm_sender_role',
    column: 'sender_role',
    values: ['client', 'counselor', 'supervisor'],
  },
  {
    table: 'treatment_curricula',
    constraint: 'CK_tc_scope',
    column: 'scope',
    // `global` — kho chung do admin quản lý, bác sĩ chỉ xem + sao chép.
    // `personal` — kho riêng của bác sĩ, sửa được.
    values: ['global', 'personal'],
  },
  {
    table: 'client_intakes',
    constraint: 'CK_ci_phq9_sev',
    column: 'phq9_severity',
    values: ['minimal', 'mild', 'moderate', 'moderately-severe', 'severe'],
    nullable: true,
  },
  {
    table: 'client_intakes',
    constraint: 'CK_ci_safety_answer',
    column: 'safety_answer',
    // Luồng 5P: client tự trả lời về nguy cơ tự hại.
    values: ['no', 'yes', 'unsure'],
    nullable: true,
  },
  {
    table: 'suicide_risk_assessments',
    constraint: 'CK_sra_risk',
    column: 'risk_level',
    values: ['low', 'moderate', 'high'],
  },
  {
    table: 'crisis_resources',
    constraint: 'CK_cr_type',
    column: 'type',
    values: ['crisis', 'emergency', 'psychological', 'facility', 'text'],
  },
  {
    table: 'thought_records',
    constraint: 'CK_tr_kind',
    column: 'kind',
    values: ['3col', '7col'],
  },
  {
    table: 'exposure_hierarchies',
    constraint: 'CK_eh_type',
    column: 'situational_type',
    values: ['in-vivo', 'imaginal', 'interoceptive'],
  },
  {
    table: 'problem_solving_records',
    constraint: 'CK_psr_step',
    column: 'solved_step',
    values: ['S', 'O', 'L', 'V', 'E', 'D'],
  },
  {
    table: 'problem_solving_records',
    constraint: 'CK_psr_status',
    column: 'implementation_status',
    values: ['pending', 'in_progress', 'done'],
  },
  {
    table: 'problem_lists',
    constraint: 'CK_pl_status',
    column: 'status',
    values: ['open', 'addressed', 'resolved'],
  },
  {
    table: 'abc_records',
    constraint: 'CK_abc_task',
    column: 'task_type',
    values: ['original', 'variation'],
  },
  {
    table: 'relaxation_practice_logs',
    constraint: 'CK_rpl_tech',
    column: 'technique',
    values: ['pmr', 'deep-breathing', 'imagery'],
  },
  {
    table: 'recurring_rules',
    constraint: 'CK_rr_freq',
    column: 'frequency',
    values: ['daily', 'weekly', 'monthly'],
  },
  {
    table: 'therapy_sessions',
    constraint: 'CK_ts_status',
    column: 'status',
    values: ['scheduled', 'in_progress', 'completed', 'cancelled', 'no-show'],
  },
  {
    table: 'handout_submissions',
    constraint: 'CK_hs_status',
    column: 'status',
    values: ['draft', 'submitted', 'reviewed'],
  },
  {
    table: 'exercises',
    constraint: 'CK_ex_status',
    column: 'status',
    values: ['assigned', 'in_progress', 'submitted', 'graded'],
  },
  {
    table: 'quiz_assignments',
    constraint: 'CK_qa_status',
    column: 'status',
    values: ['assigned', 'in_progress', 'completed'],
  },
  {
    table: 'quiz_questions',
    constraint: 'CK_qqp_type',
    column: 'type',
    values: [
      'mcq',
      'multi',
      'truefalse',
      'matching',
      'fillblank',
      'ordering',
      'wordbank',
      'flashcard',
      'hotspot',
      'likert',
      'audio',
      'video',
      'memory',
      'wheel',
    ],
  },
  {
    table: 'enrollments',
    constraint: 'CK_en_status',
    column: 'status',
    values: ['active', 'completed', 'paused', 'dropped'],
  },
  {
    table: 'session_reviews',
    constraint: 'CK_sr_grade',
    column: 'last_grade',
    values: ['again', 'hard', 'good', 'easy'],
    nullable: true,
  },
] as const;

/**
 * 16 ràng buộc miền số — biểu thức SQL Server dùng nguyên văn.
 *
 * Giữ dạng biểu thức (không tách min/max) vì có ràng buộc ghép nhiều cột
 * (`CK_tr_mood`).
 */
export const RANGE_CHECKS: readonly RangeCheck[] = [
  {
    table: 'phq9_assessments',
    constraint: 'CK_phq9_score',
    expression: 'score >= 0 AND score <= 27',
  },
  {
    table: 'client_intakes',
    constraint: 'CK_ci_phq9_score',
    // NULLABLE từ luồng 5P: không làm PHQ-9 thì không có điểm (không ghi 0).
    expression: 'phq9_score IS NULL OR (phq9_score >= 0 AND phq9_score <= 27)',
  },
  {
    table: 'client_intakes',
    constraint: 'CK_ci_gad7_score',
    expression: 'gad7_score IS NULL OR (gad7_score >= 0 AND gad7_score <= 21)',
  },
  {
    table: 'phq9_responses',
    constraint: 'CK_pr_qnum',
    expression: 'question_number >= 1 AND question_number <= 9',
  },
  {
    table: 'phq9_responses',
    constraint: 'CK_pr_value',
    expression: 'value >= 0 AND value <= 3',
  },
  {
    table: 'gad7_assessments',
    constraint: 'CK_gad7_score',
    expression: 'score >= 0 AND score <= 21',
  },
  {
    table: 'gad7_responses',
    constraint: 'CK_gr_qnum',
    expression: 'question_number >= 1 AND question_number <= 7',
  },
  {
    table: 'gad7_responses',
    constraint: 'CK_gr_value',
    expression: 'value >= 0 AND value <= 3',
  },
  {
    table: 'behavioral_activations',
    constraint: 'CK_ba_scale',
    expression: 'mastery >= 0 AND mastery <= 10 AND pleasure >= 0 AND pleasure <= 10',
  },
  {
    table: 'mood_logs',
    constraint: 'CK_ml_scale',
    expression: 'mood >= 0 AND mood <= 10',
  },
  {
    table: 'exposure_hierarchies',
    constraint: 'CK_eh_suds',
    expression: 'suds_before >= 0 AND suds_before <= 100',
  },
  {
    table: 'safety_plans',
    constraint: 'CK_sp_pct',
    expression: 'completion_percent >= 0 AND completion_percent <= 100',
  },
  {
    table: 'enrollments',
    constraint: 'CK_en_progress',
    expression: 'progress >= 0 AND progress <= 100',
  },
  {
    // Giá landing của chương trình giảng dạy (VND) — không được âm.
    table: 'treatment_curricula',
    constraint: 'CK_tc_price',
    expression: 'price >= 0',
  },
  {
    table: 'quizzes',
    constraint: 'CK_qz_pass',
    expression: 'passing_score >= 0 AND passing_score <= 100',
  },
  {
    table: 'thought_records',
    constraint: 'CK_tr_mood',
    expression:
      '(mood_before IS NULL OR (mood_before >= 0 AND mood_before <= 100)) ' +
      'AND (mood_after IS NULL OR (mood_after >= 0 AND mood_after <= 100))',
  },
] as const;

/** Toàn bộ constraint theo bảng → danh sách enum check. */
export function checksByTable(): Map<string, EnumCheck[]> {
  const map = new Map<string, EnumCheck[]>();
  for (const check of ENUM_CHECKS) {
    const list = map.get(check.table) ?? [];
    list.push(check);
    map.set(check.table, list);
  }
  return map;
}

/** Tìm một enum check theo bảng + cột. */
export function findEnumCheck(table: string, column: string): EnumCheck | undefined {
  return ENUM_CHECKS.find((c) => c.table === table && c.column === column);
}

/**
 * Sinh câu `ALTER TABLE` để áp dụng một enum check.
 *
 * `WITH NOCHECK`: không validate các dòng đang tồn tại. Dữ liệu seed hiện tại
 * đã hợp lệ theo entity, nhưng validate lại toàn bộ bảng lớn sẽ chậm và
 * có thể fail vì dữ liệu cũ. Ràng buộc vẫn có hiệu lực cho mọi `INSERT`
 * / `UPDATE` **sau** này.
 */
export function enumCheckSql(check: EnumCheck): string {
  const values = check.values.map((v) => `'${v.replace(/'/g, "''")}'`).join(',');
  const predicate = check.nullable
    ? `[${check.column}] IS NULL OR [${check.column}] IN (${values})`
    : `[${check.column}] IN (${values})`;
  return (
    `ALTER TABLE [${check.table}] WITH NOCHECK ` +
    `ADD CONSTRAINT [${check.constraint}] CHECK (${predicate})`
  );
}

/** Sinh câu `ALTER TABLE` cho ràng buộc miền số. */
export function rangeCheckSql(check: RangeCheck): string {
  return (
    `ALTER TABLE [${check.table}] WITH NOCHECK ` +
    `ADD CONSTRAINT [${check.constraint}] CHECK (${check.expression})`
  );
}

/** Toàn bộ câu `ALTER TABLE` (theo thứ tự ổn định) để apply vào DB. */
export function allCheckSql(): string[] {
  return [...ENUM_CHECKS.map(enumCheckSql), ...RANGE_CHECKS.map(rangeCheckSql)];
}

/** Tổng số constraint trong registry. */
export const TOTAL_CHECKS = ENUM_CHECKS.length + RANGE_CHECKS.length;
