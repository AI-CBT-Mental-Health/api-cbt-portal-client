import {
  PHQ9_BANDS,
  SEVERITIES,
  SEVERITY_LABEL_VI,
  SEVERITY_RANK,
  type Severity,
} from '../../../config/constants.js';

export interface Phq9Item {
  id: string;
  text: string;
}

export interface Phq9Option {
  value: number;
  label: string;
}

export const PHQ9_QUESTIONS: readonly Phq9Item[] = [
  { id: 'q1', text: 'Ít hứng thú hoặc ít niềm vui khi làm việc gì đó.' },
  { id: 'q2', text: 'Cảm thấy buồn, chán nản, hoặc tuyệt vọng.' },
  { id: 'q3', text: 'Khó ngủ, ngủ không sâu, hoặc ngủ quá nhiều.' },
  { id: 'q4', text: 'Cảm thấy mệt mỏi hoặc thiếu năng lượng.' },
  { id: 'q5', text: 'Ăn không ngon, hoặc ăn quá nhiều.' },
  {
    id: 'q6',
    text: 'Cảm thấy tệ về bản thân — hoặc cảm thấy mình thất bại, hoặc đã làm thất vọng bản thân hoặc gia đình.',
  },
  { id: 'q7', text: 'Khó tập trung vào việc gì đó, ví dụ đọc báo hoặc xem TV.' },
  {
    id: 'q8',
    text: 'Cử động hoặc nói năng chậm đến mức người khác nhận ra. Hoặc ngược lại, bồn chồn, bứt rứt hơn bình thường.',
  },
  { id: 'q9', text: 'Có ý nghĩ rằng thà chết còn hơn, hoặc ý nghĩ tự làm hại mình theo cách nào đó.' },
];

export const PHQ9_OPTIONS: readonly Phq9Option[] = [
  { value: 0, label: 'Không có' },
  { value: 1, label: 'Vài ngày' },
  { value: 2, label: 'Hơn nửa số ngày' },
  { value: 3, label: 'Gần như mỗi ngày' },
];

/** Câu 9 — ý nghĩ tự làm hại. Bất kỳ giá trị ≥ 1 đều là crisis flag. */
const CRISIS_ITEM_ID = 'q9';

export interface Phq9Severity {
  /** Dùng underscore để khớp backend; xem `normalizeSeverity()` khi so sánh. */
  level: string;
  severity: Severity;
  label: string;
  color: string;
  description: string;
}

/**
 * Chuẩn hoá mọi biến thể của chuỗi severity về dạng chuẩn hyphen-case.
 *
 * Bắt buộc: codebase frontend tồn tại HAI format song song —
 * `phq9/scoring.js` trả về `moderately_severe` (underscore) trong khi
 * JSON mock (`clients.json`, `curricula.json`) dùng `moderately-severe` (hyphen).
 * Mọi so sánh mức độ phải đi qua hàm này.
 */
export function normalizeSeverity(value: string | null | undefined): Severity | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase().replace(/_/g, '-');
  const aliases: Record<string, Severity> = {
    none: 'minimal',
    'khong-co': 'minimal',
    minimum: 'minimal',
    light: 'mild',
    'nhe': 'mild',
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

/** Chuyển điểm PHQ-9 (0-27) sang mức độ chuẩn. */
export function phq9SeverityFromScore(score: number): Phq9Severity {
  const safeScore = Math.max(0, Math.min(27, Math.round(score || 0)));
  const band = PHQ9_BANDS.find((b) => safeScore >= b.min && safeScore <= b.max) ?? PHQ9_BANDS[0]!;

  const descriptions: Record<Severity, string> = {
    minimal: 'Bạn hiện không có dấu hiệu trầm cảm đáng lo ngại.',
    mild: 'Có dấu hiệu nhẹ. Theo dõi và áp dụng các kỹ thuật tự chăm sóc.',
    moderate: 'Trầm cảm trung bình. Nên tham vấn với chuyên gia.',
    'moderately-severe': 'Trầm cảm trung bình nặng. Cần can thiệp trị liệu ngay.',
    severe: 'Trầm cảm nặng. Cần trị liệu chuyên sâu và có thể cân nhắc dùng thuốc.',
  };

  const colors: Record<Severity, string> = {
    minimal: '#10b981',
    mild: '#84cc16',
    moderate: '#f59e0b',
    'moderately-severe': '#f97316',
    severe: '#ef4444',
  };

  return {
    level: band.severity,
    severity: band.severity,
    label: SEVERITY_LABEL_VI[band.severity],
    color: colors[band.severity],
    description: descriptions[band.severity],
  };
}

export interface Phq9Result {
  score: number;
  severity: Phq9Severity;
  crisis: boolean;
  recommendations: string[];
}

export type Phq9Answers = Record<string, number | string | null | undefined>;

/**
 * Chấm điểm PHQ-9. Pure function — không import TypeORM/Express.
 *
 * @param answers Map `q1..q9` → giá trị 0-3. Thiếu/không hợp lệ = 0.
 */
export function scorePhq9(answers: Phq9Answers): Phq9Result {
  let total = 0;
  let crisisFlag = false;

  for (const question of PHQ9_QUESTIONS) {
    const raw = answers[question.id];
    const value = Math.max(0, Math.min(3, Math.round(Number(raw ?? 0)) || 0));
    total += value;
    if (question.id === CRISIS_ITEM_ID && value >= 1) {
      crisisFlag = true;
    }
  }

  const severity = phq9SeverityFromScore(total);
  return {
    score: total,
    severity,
    crisis: crisisFlag,
    recommendations: buildPhq9Recommendations(severity.severity, crisisFlag),
  };
}

function buildPhq9Recommendations(severity: Severity, crisis: boolean): string[] {
  const recs: string[] = [];

  if (crisis) {
    recs.push('Ngay lập tức liên hệ đường dây khẩn cấp: 111 (Tổng đài quốc gia) hoặc 115 (Cấp cứu).');
    recs.push('Chia sẻ với người thân hoặc bạn bè đáng tin cậy về cảm xúc của bạn.');
  }

  switch (severity) {
    case 'minimal':
      recs.push('Tiếp tục duy trì lối sống lành mạnh: tập thể dục, ngủ đủ giấc, ăn uống cân bằng.');
      recs.push('Khám phá thư viện bài viết CBT để phòng ngừa.');
      break;
    case 'mild':
      recs.push('Bắt đầu với chương trình "Khởi đầu 4 tuần" để làm quen với CBT.');
      recs.push('Thực hành mindfulness 10 phút mỗi ngày.');
      recs.push('Đánh giá lại sau 4 tuần.');
      break;
    case 'moderate':
      recs.push('Đăng ký 1-1 với tham vấn viên chuyên về trầm cảm.');
      recs.push('Cân nhắc chương trình 8 tuần về trầm cảm.');
      recs.push('Duy trì activity scheduling và mood log hằng ngày.');
      break;
    case 'moderately-severe':
      recs.push('Ưu tiên đặt lịch với tham vấn viên trong tuần này.');
      recs.push('Chương trình trị liệu sâu 8+ tuần được khuyến nghị.');
      recs.push('Thông báo cho người thân về kế hoạch điều trị để có hỗ trợ.');
      break;
    case 'severe':
      recs.push('Yêu cầu can thiện ngay. Cân nhắc khám bác sĩ tâm thần.');
      recs.push('Trị liệu kết hợp thuốc + CBT.');
      recs.push('Không ở một mình — nhờ người thân ở bên cạnh.');
      break;
  }

  return recs;
}
