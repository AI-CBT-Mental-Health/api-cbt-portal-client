/**
 * Adapter giữa kết quả ghép 5P (`recommendCounselors`) và shape xếp hạng
 * legacy mà client cũ (`/counselors/match/ranked`) vẫn đang tiêu thụ.
 *
 * ## Vì sao cần adapter
 *
 * Luồng ghép duy nhất hiện nay là 5P: `recommendCounselors` lọc ứng viên theo
 * formulation đã lưu rồi nhờ AI chọn tối đa 3 người. Route `/match/ranked`
 * (staff/supervisor) trước đây chạy `rankCounselors` — chấm điểm theo
 * PHQ-9/GAD-7 — tức là hai luồng ghép khác nhau cùng tồn tại, và điểm số
 * là thứ *client tự khai*. Route này giữ nguyên tên/shape endpoint để
 * client cũ không vỡ, nhưng **không** còn sinh điểm từ điểm số.
 *
 * ## Về `matchScore`
 *
 * `matchScore` là điểm phù hợp 0..100 mà UI cũ hiển thị. Ở luồng 5P không
 * có điểm số lâm sàng nào để chấm, nên điểm được **suy ra từ thứ tự AI**
 * (người được chọn đầu = phù hợp nhất) chứ không phải từ PHQ-9. Điểm này
 * chỉ để giữ UI cũ chạy được — nó phản ánh thứ tự, không phải chẩn đoán.
 */

/** Shape tối thiểu của 1 hồ sơ tham vấn viên mà `recommendCounselors` cần. */
export interface MatchableCounselorView {
  id: string;
  specialty: string[];
  populationSuitability?: string[];
  crisisCompetent?: boolean;
  maxSeverity?: string;
  treatmentModalities?: string[];
  sessionFormats?: string[];
  experience?: number;
  [key: string]: unknown;
}

/**
 * Shape legacy mà `/counselors/match/ranked` trả về.
 *
 * `matchScore` / `reasons` là phần tương thích ngược: xem `RANK_SCORE_BY_POSITION`.
 */
export interface LegacyRankedCounselor {
  id: string;
  matchScore: number;
  reasons: string[];
  aiExplanation: string;
  [key: string]: unknown;
}

/**
 * Điểm phù hợp suy ra từ thứ tự AI.
 *
 * Người được AI xếp hạng đầu nhận điểm cao nhất, mỗi người kế tiếp thấp
 * hơn một bậc, và luôn giữ dương — vì đây là *thứ tự*, không phải thang
 * lâm sàng. Ba người được chọn (giới hạn của `recommendCounselors`) lần lượt
 * nhận 100 / 92 / 84.
 */
const RANK_SCORE_BY_POSITION = [100, 92, 84] as const;

/**
 * Điểm cho người ngoài danh sách AI chọn (trong `otherCounselors`).
 *
 * Thấp hơn mọi người được chọn nhưng vẫn dương — UI cũ kiểm tra
 * `typeof matchScore === 'number'` để quyết định có hiện điểm hay không.
 */
const FALLBACK_SCORE = 60;

/**
 * Map kết quả 5P sang shape legacy.
 *
 * - `counselors` (được AI chọn) → `matchScore` giảm dần theo thứ tự AI,
 *   `reasons` = 1 giải thích của AI (UI cũ đọc `reasons[0]` làm subtitle).
 * - `otherCounselors` (không được chọn) → `matchScore` thấp, `reasons` rỗng
 *   để UI không ám chỉ bác sĩ "không đủ chuyên môn".
 *
 * `aiExplanation` luôn được giữ lại: đó là lý do cụ thể cho từng người.
 */
export function toLegacyRankedCounselors<
  T extends MatchableCounselorView & { aiExplanation?: string },
>(
  recommended: readonly T[],
  others: readonly T[],
): { counselors: LegacyRankedCounselor[]; otherCounselors: LegacyRankedCounselor[] } {
  const counselors = recommended.map((c, index) => {
    const score = RANK_SCORE_BY_POSITION[index] ?? RANK_SCORE_BY_POSITION[RANK_SCORE_BY_POSITION.length - 1]!;
    const explanation = (c.aiExplanation ?? '').trim();
    return {
      ...c,
      aiExplanation: explanation,
      matchScore: score,
      reasons: explanation ? [explanation] : [],
    };
  });

  const otherCounselors = others.map((c) => ({
    ...c,
    aiExplanation: c.aiExplanation ?? '',
    matchScore: FALLBACK_SCORE,
    reasons: [],
  }));

  return { counselors, otherCounselors };
}
