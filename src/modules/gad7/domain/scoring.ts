import { GAD7_BANDS, SEVERITY_LABEL_VI, type Severity } from '../../../config/constants.js';

export interface Gad7Item {
  id: string;
  text: string;
}

export const GAD7_QUESTIONS: readonly Gad7Item[] = [
  { id: 'q1', text: 'Cảm thấy lo lắng, hồi hộp hoặc bồn chồn.' },
  { id: 'q2', text: 'Không thể ngừng hoặc kiểm soát lo lắng.' },
  { id: 'q3', text: 'Lo lắng quá nhiều về nhiều thứ.' },
  { id: 'q4', text: 'Khó thư giãn.' },
  { id: 'q5', text: 'Khó ngồi yên do lo lắng.' },
  { id: 'q6', text: 'Trở nên bực bội hoặc dễ kích động.' },
  { id: 'q7', text: 'Cảm thấy sợ hãi như thể điều tệ đại sắp xảy ra.' },
];

export interface Gad7Severity {
  level: string;
  severity: Severity;
  label: string;
  color: string;
  description: string;
}

const GAD7_COLORS: Record<Severity, string> = {
  minimal: '#10b981',
  mild: '#84cc16',
  moderate: '#f59e0b',
  'moderately-severe': '#f97316',
  severe: '#ef4444',
};

const GAD7_DESCRIPTIONS: Record<Severity, string> = {
  minimal: 'Mức lo âu tối thiểu, không đáng lo ngại về lâm sàng.',
  mild: 'Lo âu nhẹ. Có thể tự xử lý bằng kỹ thuật thư giãn.',
  moderate: 'Lo âu trung bình. Nên tham vấn chuyên gia.',
  'moderately-severe': 'Lo âu nặng. Cần can thiệp trị liệu.',
  severe: 'Lo âu rất nặng. Cần đánh giá chuyên môn ngay.',
};

/** Điểm GAD-7 (0-21) → mức độ chuẩn. */
export function gad7SeverityFromScore(score: number): Gad7Severity {
  const safeScore = Math.max(0, Math.min(21, Math.round(score || 0)));
  const band = GAD7_BANDS.find((b) => safeScore >= b.min && safeScore <= b.max) ?? GAD7_BANDS[0]!;
  return {
    level: band.severity,
    severity: band.severity,
    label: SEVERITY_LABEL_VI[band.severity],
    color: GAD7_COLORS[band.severity],
    description: GAD7_DESCRIPTIONS[band.severity],
  };
}

export interface Gad7Result {
  score: number;
  severity: Gad7Severity;
  recommendations: string[];
}

export type Gad7Answers = Record<string, number | string | null | undefined>;

/** Chấm điểm GAD-7. Pure function. */
export function scoreGad7(answers: Gad7Answers): Gad7Result {
  let total = 0;

  for (const question of GAD7_QUESTIONS) {
    const raw = answers[question.id];
    const value = Math.max(0, Math.min(3, Math.round(Number(raw ?? 0)) || 0));
    total += value;
  }

  const severity = gad7SeverityFromScore(total);
  return { score: total, severity, recommendations: buildRecommendations(severity.severity) };
}

function buildRecommendations(severity: Severity): string[] {
  const recs: string[] = [];
  switch (severity) {
    case 'minimal':
      recs.push('Duy trì lối sống lành mạnh, tập thể dục đều đặn.');
      break;
    case 'mild':
      recs.push('Thực hành thư giãn cơ tiến trình (PMR) 10 phút mỗi ngày.');
      recs.push('Đánh giá lại sau 2 tuần.');
      break;
    case 'moderate':
      recs.push('Tham vấn chuyên viên tâm lý hoặc bác sĩ tâm thần.');
      recs.push('Thực hành kỹ thuật thở sâu 10 phút, 2 lần mỗi ngày.');
      break;
    case 'moderately-severe':
      recs.push('Cần đánh giá chuyên môn và bắt đầu điều trị có hướng dẫn.');
      break;
    case 'severe':
      recs.push('Yêu cầu đánh giá chuyên môn khẩn cấp, có thể cần thuốc.');
      break;
  }
  return recs;
}
