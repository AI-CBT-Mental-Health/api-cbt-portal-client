/**
 * Clients domain rules — thuần, không cần DB.
 *
 * ## Phase D — bác sĩ KHÔNG tự nhận bệnh nhân
 *
 * Trước Phase D, bác sĩ tự `accept` yêu cầu kết nối / tự `claim` bệnh nhân
 * chưa có counselor. Điều đó vô hiệu hoá hoàn toàn kênh duyệt của giám sát
 * viên: `client_profiles.assigned_counselor_id` bị ghi thẳng bởi chính bác
 * sĩ, không ai xem hồ sơ, không ai chịu trách nhiệm về bài toán phân công.
 *
 * Nay việc gán bệnh nhân là **quyết định của giám sát viên**:
 *  - Bác sĩ gửi yêu cầu → supervisor duyệt (`supervisor-approve`) hoặc đề
 *    xuất bác sĩ khác (`supervisor-reject` + `suggestedCounselorId`).
 *  - Bác sĩ chỉ có thể **từ chối** yêu cầu không phù hợp.
 *
 * @module clients/domain/clientsRules
 */

export type ClaimActorRole = 'client' | 'therapist' | 'supervisor' | 'admin';

/**
 * Phase D — chặn đường cũ: bác sĩ không tự nhận / tự gán bệnh nhân.
 *
 * @param actorRole - role của người thực hiện
 * @returns `null` nếu OK, hoặc thông báo lỗi tiếng Việt
 */
export function assertCounselorCannotClaim(
  actorRole: ClaimActorRole,
): string | null {
  if (actorRole === 'therapist') {
    return 'Bác sĩ không thể tự nhận bệnh nhân. Việc phân công phải do giám sát viên thực hiện.';
  }
  return null;
}
