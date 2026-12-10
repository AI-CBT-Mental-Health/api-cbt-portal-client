/**
 * Hằng số dùng chung cho toàn bộ backend.
 * Nguồn: src/shared/constants/roles.js của frontend + Provider/Therapist Guide.
 */

/** 4 role của hệ thống, khớp chính xác với frontend. */
export const ROLES = ['client', 'therapist', 'supervisor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_HOME_PATH: Record<Role, string> = {
  client: '/client/dashboard',
  therapist: '/therapist/dashboard',
  supervisor: '/supervisor/dashboard',
  admin: '/admin/dashboard',
};

/** Register chỉ cho phép 2 role này — supervisor/admin chỉ seed được. */
export const SELF_REGISTER_ROLES: readonly Role[] = ['client', 'therapist'];

export const USER_STATUSES = ['active', 'inactive', 'locked'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/**
 * Mức độ nghiêm trọng lâm sàng. Chuẩn hoá cả hai format từng tồn tại trong hệ
 * thống: `moderately-severe` (hyphen) và `moderately_severe` (underscore).
 * Mọi nơi đọc phải đi qua `normalizeSeverity()`.
 */
export const SEVERITIES = [
  'minimal',
  'mild',
  'moderate',
  'moderately-severe',
  'severe',
] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Thứ tự tăng dần — dùng để so sánh mức độ. */
export const SEVERITY_RANK: Record<Severity, number> = {
  minimal: 0,
  mild: 1,
  moderate: 2,
  'moderately-severe': 3,
  severe: 4,
};

export const SEVERITY_LABEL_VI: Record<Severity, string> = {
  minimal: 'Tối thiểu',
  mild: 'Nhẹ',
  moderate: 'Trung bình',
  'moderately-severe': 'Trung bình nặng',
  severe: 'Nặng',
};

/**
 * Chuẩn hoá mọi biến thể của chuỗi severity về dạng chuẩn hyphen-case.
 *
 * Dữ liệu cũ từng tồn tại hai format song song (`moderately_severe` và
 * `moderately-severe`) cùng các bí danh tiếng Việt. Mọi so sánh mức độ phải
 * đi qua hàm này.
 */
export function normalizeSeverity(value: string | null | undefined): Severity | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase().replace(/_/g, '-');
  const aliases: Record<string, Severity> = {
    none: 'minimal',
    'khong-co': 'minimal',
    minimum: 'minimal',
    light: 'mild',
    nhe: 'mild',
    'trung-binh': 'moderate',
    'moderately-severe': 'moderately-severe',
    'mod-severe': 'moderately-severe',
    'trung-binh-nang': 'moderately-severe',
    nang: 'severe',
  };
  const direct = SEVERITIES.find((s) => s === normalized);
  if (direct) return direct;
  return aliases[normalized] ?? null;
}

/** So sánh hai mức độ bất kể định dạng. Trả về số âm/0/dương như comparator. */
export function compareSeverity(a: string, b: string): number {
  const rankA = SEVERITY_RANK[normalizeSeverity(a) ?? 'minimal'];
  const rankB = SEVERITY_RANK[normalizeSeverity(b) ?? 'minimal'];
  return rankA - rankB;
}

/**
 * 11 cognitive distortions — Provider Guide (Identifying Maladaptive Thoughts).
 * Dùng làm enum chuẩn cho thought records.
 */
export const COGNITIVE_DISTORTIONS = [
  'all-or-nothing',
  'catastrophizing',
  'discounting-the-positive',
  'emotional-reasoning',
  'labeling',
  'magnification-minimization',
  'mental-filter',
  'mind-reading',
  'overgeneralization',
  'personalization',
  'should-must-statements',
] as const;
export type CognitiveDistortion = (typeof COGNITIVE_DISTORTIONS)[number];

export const COGNITIVE_DISTORTION_LABEL_VI: Record<CognitiveDistortion, string> = {
  'all-or-nothing': 'Tư duy tất cả hoặc không có gì',
  catastrophizing: 'Thổi phóng đại tình thế',
  'discounting-the-positive': 'Bỏ qua điều tích cực',
  'emotional-reasoning': 'Lập luận theo cảm xúc',
  labeling: 'Gán nhãn',
  'magnification-minimization': 'Phóng đại hoặc thu nhỏ',
  'mental-filter': 'Bộ lọc tư duy',
  'mind-reading': 'Đoán ý người khác',
  overgeneralization: 'Khái quát hoá quá mức',
  personalization: 'Đổ lỗi cá nhân',
  'should-must-statements': 'Câu mệnh lệnh phải/đáng lẽ',
};

/** Các bước SOLVED — Problem Solving module. */
export const SOLVED_STEPS = ['S', 'O', 'L', 'V', 'E', 'D'] as const;
export type SolvedStep = (typeof SOLVED_STEPS)[number];

export const SOLVED_STEP_DETAIL: Record<SolvedStep, { vi: string; en: string }> = {
  S: { vi: 'Chọn một vấn đề cụ thể', en: 'Select a specific problem' },
  O: { vi: 'Mở rộng góc nhìn', en: 'Open your mind' },
  L: { vi: 'Liệt kê các giải pháp khả thi', en: 'List possible solutions' },
  V: { vi: 'Xác minh giải pháp tốt nhất', en: 'Verify best solution' },
  E: { vi: 'Thực hiện giải pháp (các bước và khung thời gian)', en: 'Enact solution steps and time frame' },
  D: { vi: 'Đánh giá giải pháp có hiệu quả không', en: 'Decide if your solution worked' },
};

/** Loại hình exposure — Provider Guide Module 14. */
export const EXPOSURE_TYPES = ['in-vivo', 'imaginal', 'interoceptive'] as const;
export type ExposureType = (typeof EXPOSURE_TYPES)[number];

/** Kỹ thuật thư giãn — Relaxation module. */
export const RELAXATION_TECHNIQUES = ['pmr', 'deep-breathing', 'imagery'] as const;
export type RelaxationTechnique = (typeof RELAXATION_TECHNIQUES)[number];

export const RELAXATION_TECHNIQUE_LABEL_VI: Record<RelaxationTechnique, string> = {
  pmr: 'Thư giãn cơ tiến trình (PMR)',
  'deep-breathing': 'Hô hấp sâu',
  imagery: 'Tưởng tượng có hướng dẫn',
};

/** 14 loại câu quiz — discriminator cho quiz_questions. */
export const QUIZ_QUESTION_TYPES = [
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
] as const;
export type QuizQuestionType = (typeof QUIZ_QUESTION_TYPES)[number];

/** Mức nguy cơ tự sát — C-SSRS theo Provider Guide p.57. */
export const RISK_LEVELS = ['low', 'moderate', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const RISK_LEVEL_LABEL_VI: Record<RiskLevel, string> = {
  low: 'Thấp',
  moderate: 'Trung bình',
  high: 'Cao',
};

/** Cảnh báo an toàn: Brief CBT không dành cho can thiệp khủng hoảng. */
export const CRISIS_RESPONSE_NOTE =
  'Theo Provider Guide, Brief CBT không phù hợp cho can thiệp khủng hoảng. ' +
  'Bệnh nhân cần được ổn định và chuyển tuyến trước khi tiếp tục liệu pháp.';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
