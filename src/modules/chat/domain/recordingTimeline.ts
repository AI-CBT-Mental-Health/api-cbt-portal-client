/**
 * Recording timeline — quy tắc chọn bản ghi đại diện cho timeline chat.
 *
 * ## Bối cảnh
 *
 * Cả 2 đầu cuộc gọi (client + bác sĩ) đều ghi âm và upload **cùng 1 `callId`**.
 * Server lưu 1 row `session_recordings` cho mỗi lần upload → cùng 1 cuộc gọi
 * có thể xuất hiện nhiều row.
 *
 * Timeline chat chỉ hiển thị **1** tin cho mỗi `callId`:
 *  - Ưu tiên bản ghi **dài nhất** (nhiều giây hơn ⇒ nhiều nội dung hơn).
 *  - Khi trùng thời lượng → tie-break **deterministic** theo `id` tăng dần
 *    (để 2 lần gọi cùng data trả về cùng kết quả).
 *
 * Hàm thuần — không cần DB.
 */

/**
 * Tiền tố id của tin nhắn chứa bản ghi.
 *
 * `call-recording-${recording.id}` — id **ổn định**: cùng 1 bản ghi luôn ra
 * cùng 1 id message ⇒ FE render/dedupe ổn định qua nhiều lần refetch.
 */
export const RECORDING_MESSAGE_ID_PREFIX = 'call-recording-';

/** Shape tối thiểu của 1 bản ghi cần để dựng timeline. */
export interface RecordingCandidate {
  id: string;
  /** Id cuộc gọi — khóa dedupe. */
  callId: string;
  durationSeconds: number;
  mime: string;
  createdAt: string;
}

/**
 * Chọn bản ghi đại diện từ 1 nhóm candidate cùng `callId`.
 *
 * @returns Bản ghi dài nhất; tie → id nhỏ nhất. `null` nếu danh sách rỗng.
 */
export function selectCanonicalRecording(
  candidates: readonly RecordingCandidate[],
): RecordingCandidate | null {
  if (candidates.length === 0) return null;

  return candidates.reduce((best, current) => {
    if (current.durationSeconds !== best.durationSeconds) {
      return current.durationSeconds > best.durationSeconds ? current : best;
    }
    // Trùng thời lượng → id nhỏ hơn thắng (deterministic).
    return current.id < best.id ? current : best;
  });
}

/**
 * Dedupe danh sách bản ghi theo `callId`, giữ 1 bản ghi đại diện mỗi callId.
 *
 * Thứ tự output: theo `callId` tăng dần — ổn định giữa các request.
 */
export function dedupeRecordingsByCallId(
  candidates: readonly RecordingCandidate[],
): RecordingCandidate[] {
  const byCallId = new Map<string, RecordingCandidate[]>();
  for (const candidate of candidates) {
    const group = byCallId.get(candidate.callId);
    if (group) group.push(candidate);
    else byCallId.set(candidate.callId, [candidate]);
  }

  const out: RecordingCandidate[] = [];
  for (const callId of [...byCallId.keys()].sort()) {
    const canonical = selectCanonicalRecording(byCallId.get(callId)!);
    if (canonical) out.push(canonical);
  }
  return out;
}
