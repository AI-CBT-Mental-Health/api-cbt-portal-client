/**
 * Unit test — chính sách chọn người nhận wrap (`domain/wrapRecipientPolicy.ts`).
 *
 * Logic thuần tuý, không đụng DB → test ma trận không cần database.
 */
import { describe, expect, it } from 'vitest';

import {
  MAX_WRAP_RECIPIENTS,
  selectWrapRecipients,
} from '../../../src/modules/crypto/domain/wrapRecipientPolicy.js';

const SENDER = 'u-sender';
const PEER = 'u-peer';

describe('selectWrapRecipients — 2 thành viên thread', () => {
  it('luôn gồm người gửi và bạn kia', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: [],
    });
    expect(result.recipientUserIds).toEqual([SENDER, PEER]);
    expect(result.droppedSupervisorIds).toEqual([]);
  });

  it('người gửi KHÔNG tự wrap cho mình 2 lần khi bạn kia là chính mình', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: SENDER,
      supervisorIds: [],
    });
    expect(result.recipientUserIds).toEqual([SENDER]);
  });

  it('peer null → chỉ có người gửi', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: null,
      supervisorIds: [],
    });
    expect(result.recipientUserIds).toEqual([SENDER]);
  });
});

describe('selectWrapRecipients — supervisor escrow', () => {
  it('thêm supervisor được phân công vào danh sách', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: ['u-sup-1'],
    });
    expect(result.recipientUserIds).toEqual([SENDER, PEER, 'u-sup-1']);
    expect(result.droppedSupervisorIds).toEqual([]);
  });

  it('loại supervisor trùng với thành viên thread', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: [SENDER, PEER, 'u-sup-1'],
    });
    expect(result.recipientUserIds).toEqual([SENDER, PEER, 'u-sup-1']);
  });

  it('loại supervisor trùng lặp', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: ['u-sup-1', 'u-sup-1'],
    });
    expect(result.recipientUserIds).toEqual([SENDER, PEER, 'u-sup-1']);
  });

  it('thứ tự supervisor ổn định (sort theo id)', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: ['u-sup-c', 'u-sup-a', 'u-sup-b'],
    });
    expect(result.recipientUserIds).toEqual([SENDER, PEER, 'u-sup-a', 'u-sup-b', 'u-sup-c']);
  });
});

describe('selectWrapRecipients — giới hạn 5 người nhận', () => {
  it('cắt supervisor vượt giới hạn và BÁO CÁO (không cắt âm thầm)', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: ['u-sup-1', 'u-sup-2', 'u-sup-3', 'u-sup-4', 'u-sup-5'],
    });
    expect(result.recipientUserIds).toHaveLength(MAX_WRAP_RECIPIENTS);
    // 2 thành viên luôn được giữ.
    expect(result.recipientUserIds).toContain(SENDER);
    expect(result.recipientUserIds).toContain(PEER);
    // 5 giới hạn - 2 thành viên = 3 supervisor được giữ, 2 bị cắt → phải
    // trả về để caller log cảnh báo.
    expect(result.droppedSupervisorIds).toEqual(['u-sup-4', 'u-sup-5']);
  });

  it('giới hạn tuỳ chỉnh', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: ['u-sup-1', 'u-sup-2', 'u-sup-3'],
      maxRecipients: 3,
    });
    expect(result.recipientUserIds).toHaveLength(3);
    expect(result.droppedSupervisorIds).toEqual(['u-sup-2', 'u-sup-3']);
  });

  it('giới hạn <= số thành viên → vẫn giữ đủ 2 thành viên', () => {
    const result = selectWrapRecipients({
      senderId: SENDER,
      peerUserId: PEER,
      supervisorIds: ['u-sup-1'],
      maxRecipients: 1,
    });
    expect(result.recipientUserIds).toEqual([SENDER, PEER]);
    expect(result.droppedSupervisorIds).toEqual(['u-sup-1']);
  });
});
