/**
 * Chính sách mã hoá cho 1 thread — resolve "bên kia" rồi áp luật E2E.
 *
 * ## Vì sao tách riêng khỏi `chatSocket.ts`
 *
 * `chatSocket.ts` là gateway (socket.io) — khó test không cần server thật.
 * Luật "ai là peer của ai" + "plaintext có bị chặn không" là logic thuần tuý
 * nên nằm ở đây, còn `chatSocket.ts` chỉ gọi vào.
 *
 * Module này KHÔNG đọc `CHAT_ENCRYPTION_MODE` — chế độ mã hoá toàn cục là
 * cấu hình deployment, còn luật bên dưới là quyết định nghiệp vụ E2E
 * (xem `modules/crypto/domain/e2ePolicy.ts`).
 */
import { evaluateSendPolicy, type SendPolicyResult } from '../../crypto/domain/e2ePolicy.js';
import type { ChatThreadKind } from './chatSupervision.js';

/** Thread tối thiểu cần để áp luật mã hoá. */
export interface EncryptionPolicyThread {
  kind: ChatThreadKind;
  clientId: string;
  counselorId: string | null;
}

/** Nguồn truy vấn "user này đã setup E2E key chưa". */
export interface KeyPresenceChecker {
  hasKey(userId: string): Promise<boolean>;
}

/**
 * Bên kia của `senderId` trong thread — `null` nếu không có.
 *
 * - Thread `care`: client ↔ bác sĩ. Client thấy bác sĩ là peer; bác sĩ thấy
 *   client là peer.
 * - Thread `supervision` (và mọi kind khác): không có peer — luồng giám sát
 *   không mã hoá đầu-cuối.
 */
export function resolvePeerUserId(thread: EncryptionPolicyThread, senderId: string): string | null {
  if (thread.kind !== 'care') return null;
  if (senderId === thread.clientId) return thread.counselorId;
  if (thread.counselorId !== null && senderId === thread.counselorId) {
    return thread.clientId;
  }
  return null;
}

/**
 * Đánh giá chính sách gửi tin cho 1 thread từ góc nhìn người gửi.
 *
 * Chỉ khi **cả hai** bên của thread `care` đã setup E2E key thì plaintext
 * mới bị chặn (`ENCRYPTION_REQUIRED`).
 */
export async function resolveSendPolicy(
  thread: EncryptionPolicyThread,
  senderId: string,
  keys: KeyPresenceChecker,
): Promise<SendPolicyResult> {
  const peerId = resolvePeerUserId(thread, senderId);
  const senderHasKey = await keys.hasKey(senderId);
  const peerHasKey = peerId ? await keys.hasKey(peerId) : false;

  return evaluateSendPolicy({
    kind: thread.kind,
    senderId,
    clientId: thread.clientId,
    counselorId: thread.counselorId ?? '',
    senderHasKey,
    peerHasKey,
  });
}
