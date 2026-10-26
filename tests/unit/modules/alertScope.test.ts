import { describe, expect, it } from 'vitest';

import {
  ALERT_SCOPES,
  CONNECTION_ALERT_TYPES,
  excludedAlertTypes,
  isConnectionAlertType,
} from '@/modules/alerts/domain/alertScope.js';

/**
 * Vì sao test những thứ "chỉ là hằng số": danh sách này phải khớp CHÍNH XÁC
 * các `type` mà module connection-requests ghi vào bảng `alerts`. Nếu một
 * module thêm loại mới mà quên khai báo ở đây, cùng một yêu cầu kết nối lại
 * xuất hiện trong hàng đợi triage — đúng lỗi mà scope `clinical` sinh ra để
 * dẹp.
 */
describe('alertScope', () => {
  it('che các loại thông báo của luồng yêu cầu kết nối', () => {
    expect(CONNECTION_ALERT_TYPES).toEqual(
      expect.arrayContaining([
        'connection_request',
        'connection_approved',
        'connection_accepted',
        'connection_suggested',
        'connection_declined',
      ]),
    );
  });

  it('KHÔNG che các loại cần supervisor xử lý thật', () => {
    // `race_timeout_escalate` = race hết hạn, phải assign thủ công.
    expect(isConnectionAlertType('race_timeout_escalate')).toBe(false);
    // Alert lâm sàng từ crisis detector / TVV tạo tay.
    expect(isConnectionAlertType('crisis')).toBe(false);
    expect(isConnectionAlertType('chat_risk')).toBe(false);
    expect(isConnectionAlertType('ai_proposed_session')).toBe(false);
  });

  it('scope clinical trả danh sách loại cần loại trừ', () => {
    expect([...excludedAlertTypes('clinical')]).toEqual([...CONNECTION_ALERT_TYPES]);
  });

  it('scope all không loại trừ gì (giữ hành vi cũ)', () => {
    expect([...excludedAlertTypes('all')]).toEqual([]);
    expect([...excludedAlertTypes()]).toEqual([]);
  });

  it('giá trị scope hợp lệ khớp schema route', () => {
    expect([...ALERT_SCOPES]).toEqual(['all', 'clinical']);
  });
});
