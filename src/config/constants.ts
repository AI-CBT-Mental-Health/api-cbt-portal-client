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
 * Mức độ trầm cảm. Chuẩn hoá cả hai format đang tồn tại trong frontend:
 * JSON mock dùng `moderately-severe`, còn phq9/scoring.js trả về `moderately_severe`.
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

/** Khoảng điểm PHQ-9 theo băng đo lường chuẩn. */
export const PHQ9_BANDS = [
  { min: 0, max: 4, severity: 'minimal' },
  { min: 5, max: 9, severity: 'mild' },
  { min: 10, max: 14, severity: 'moderate' },
  { min: 15, max: 19, severity: 'moderately-severe' },
  { min: 20, max: 27, severity: 'severe' },
] as const satisfies ReadonlyArray<{ min: number; max: number; severity: Severity }>;

/** Khoảng điểm GAD-7 theo băng đo lường chuẩn. */
export const GAD7_BANDS = [
  { min: 0, max: 4, severity: 'minimal' },
  { min: 5, max: 9, severity: 'mild' },
  { min: 10, max: 14, severity: 'moderate' },
  { min: 15, max: 21, severity: 'severe' },
] as const satisfies ReadonlyArray<{ min: number; max: number; severity: Severity }>;

/** Câu 9 của PHQ-9 — ngưỡng bất kỳ dương đều cần can thiệp khủng hoảng. */
export const PHQ9_CRISIS_ITEM = 9;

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
  S: { vi: 'Chọn vấn đề', en: 'Select the problem' },
  O: { vi: 'Nêu các lựa chọn', en: 'Open up the alternatives' },
  L: { vi: 'Nhìn xét khả năng', en: 'Look at the likelihood' },
  V: { vi: 'Cân nhắc hệ quả', en: 'Consider the consequences' },
  E: { vi: 'Trải nghiệm và đánh giá', en: 'Emotionally experience and evaluate' },
  D: { vi: 'Thực hiện kế hoạch', en: 'Decide and act' },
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
