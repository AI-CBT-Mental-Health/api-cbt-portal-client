/**
 * Trạng thái khoá E2E của một thread — dùng để FE biết:
 * - mình đã có khoá chưa (`myHasKey`);
 * - bên kia đã có khoá chưa (`peerHasKey`);
 * - có bắt buộc mã hoá không (`enforcement`).
 *
 * ## Vì sao query thẳng `chat_threads` thay vì gọi `chatService`
 *
 * Module `crypto` không được phụ thuộc `chatService` (module chat do worker
 * khác sở hữu, và import ngược sẽ tạo vòng phụ thuộc giữa 2 module). Vì vậy
 * ta query thẳng bằng Drizzle trong chính module `crypto`.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { chatThreads } from '../../../database/drizzle/schema.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import type { Role } from '../../../config/constants.js';
import { CryptoKeyService } from '../domain/cryptoKeyService.js';

/** Loại thread — `care` (client <-> bác sĩ) hoặc `supervision`. */
export type ThreadKind = 'care' | 'supervision';

/** Mức ép buộc mã hoá trong thread. */
export type KeyEnforcement = 'required' | 'pending' | 'not_applicable';

/** Trạng thái khoá của 1 thread, nhìn từ góc độ của người xem. */
export interface ThreadKeyStatus {
  threadId: string;
  kind: ThreadKind;
  /** User đang xem (chính viewer). */
  myUserId: string;
  /** `keyId` của khoá active của viewer (`null` nếu chưa thiết lập). */
  myKeyId: string | null;
  /** Viewer đã thiết lập E2E key chưa. */
  myHasKey: boolean;
  /** Bên kia của thread (`null` cho luồng giám sát / supervisor / admin). */
  peerUserId: string | null;
  /** Bên kia đã thiết lập E2E key chưa. */
  peerHasKey: boolean;
  /** `keyId` của khoá active của bên kia. */
  peerKeyId: string | null;
  /** Public key X25519 của bên kia (base64) — FE dùng để mã hoá. */
  peerPublicKey: string | null;
  /** Public key Ed25519 của bên kia (base64) — FE dùng để verify chữ ký. */
  peerSigningPublicKey: string | null;
  /** `required` = cả hai đã có khoá; `pending` = chỉ một bên; `not_applicable` = không áp dụng. */
  enforcement: KeyEnforcement;
}

export class KeyStatusService {
  private readonly keys: CryptoKeyService;

  constructor(private readonly db: Db) {
    this.keys = new CryptoKeyService(db);
  }

  /**
   * Trạng thái khoá E2E của thread theo góc nhìn của `viewerId`.
   *
   * @param threadId Thread cần tra
   * @param viewerId User đang xem
   * @param viewerRole Vai trò của user đang xem
   * @throws AppError NOT_FOUND nếu viewer không phải thành viên của thread.
   */
  async getThreadStatus(
    threadId: string,
    viewerId: string,
    viewerRole: Role,
  ): Promise<ThreadKeyStatus> {
    const rows = await this.db
      .select({
        id: chatThreads.id,
        kind: chatThreads.kind,
        clientId: chatThreads.clientId,
        counselorId: chatThreads.counselorId,
        supervisorId: chatThreads.supervisorId,
      })
      .top(1)
      .from(chatThreads)
      .where(and(eq(chatThreads.id, threadId), isNull(chatThreads.deletedAt)));

    const thread = rows[0];
    if (!thread) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }

    const kind: ThreadKind = thread.kind === 'supervision' ? 'supervision' : 'care';

    // Xác định "tôi" và "bên kia" theo vai trò của viewer.
    const { myUserId, peerUserId } = resolveParticipants({
      kind,
      viewerId,
      viewerRole,
      clientId: thread.clientId,
      counselorId: thread.counselorId,
      supervisorId: thread.supervisorId,
    });

    const myKey = myUserId ? await this.keys.getActiveKeyByUser(myUserId) : null;
    const peerKey = peerUserId ? await this.keys.getActiveKeyByUser(peerUserId) : null;

    const myHasKey = myKey !== null;
    const peerHasKey = peerKey !== null;

    let enforcement: KeyEnforcement;
    if (kind === 'supervision' || viewerRole === 'supervisor' || viewerRole === 'admin') {
      enforcement = 'not_applicable';
    } else if (myHasKey && peerHasKey) {
      enforcement = 'required';
    } else {
      enforcement = 'pending';
    }

    return {
      threadId: thread.id,
      kind,
      myUserId,
      myKeyId: myKey?.keyId ?? null,
      myHasKey,
      peerUserId,
      peerHasKey,
      peerKeyId: peerKey?.keyId ?? null,
      peerPublicKey: peerKey?.publicKey ?? null,
      peerSigningPublicKey: peerKey?.signingPublicKey ?? null,
      enforcement,
    };
  }
}

interface ResolveParticipantsInput {
  kind: ThreadKind;
  viewerId: string;
  viewerRole: Role;
  clientId: string;
  counselorId: string | null;
  supervisorId: string | null;
}

/**
 * Xác định ai là "tôi" và ai là "bên kia" trong thread.
 *
 * - Thread `care`: client ↔ bác sĩ. Client thấy bác sĩ là peer; bác sĩ thấy
 *   client là peer.
 * - Thread `supervision` hoặc viewer là `supervisor`/`admin`: không có peer
 *   (mã hoá không áp dụng cho luồng giám sát).
 *
 * @throws AppError NOT_FOUND nếu viewer không thuộc thread.
 */
function resolveParticipants(input: ResolveParticipantsInput): {
  myUserId: string;
  peerUserId: string | null;
} {
  const { kind, viewerId, viewerRole, clientId, counselorId, supervisorId } = input;

  if (viewerRole === 'supervisor' || viewerRole === 'admin') {
    // Supervisor chỉ được xem thread mình phụ trách; admin xem được tất cả.
    if (viewerRole === 'supervisor' && kind === 'supervision' && supervisorId !== viewerId) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }
    if (viewerRole === 'supervisor' && kind === 'care' && counselorId !== viewerId) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }
    return { myUserId: viewerId, peerUserId: null };
  }

  if (kind === 'supervision') {
    // Luồng giám sát: client có thể xem thread của mình, nhưng không mã hoá.
    if (viewerRole === 'client' && clientId !== viewerId) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }
    if (viewerRole === 'therapist' && counselorId !== viewerId) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }
    return { myUserId: viewerId, peerUserId: null };
  }

  // Thread `care`.
  if (viewerRole === 'client') {
    if (clientId !== viewerId) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }
    return { myUserId: viewerId, peerUserId: counselorId };
  }

  if (viewerRole === 'therapist') {
    if (counselorId !== viewerId) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }
    return { myUserId: viewerId, peerUserId: clientId };
  }

  throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
}
