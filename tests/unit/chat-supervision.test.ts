/**
 * Chat giám sát (client ↔ supervisor) — luật domain thuần, không cần DB.
 *
 * Thread `kind='supervision'` mở được TRƯỚC khi client có bác sĩ. Ba quy tắc
 * cốt lõi:
 *
 * 1. `assertCanMessage` phải nhận `supervisorId` — nếu không, supervisor sẽ
 *    bị chặn 403 ở mọi endpoint của thread giám sát (chat, read, archive).
 * 2. `senderRole` suy ra từ 3 phía (client / counselor / supervisor), không
 *    phải 2 phía — thread giám sát không có counselor.
 * 3. Client chỉ mở được thread giám sát SAU KHI đã hoàn tất đánh giá ban
 *    đầu (`client_intakes.completed_at`), vì supervisor cần hồ sơ để duyệt.
 */
import { describe, expect, it } from 'vitest';

import {
  assertCanMessageInThread,
  callPeersOf,
  resolveThreadAccess,
  resolveSenderRole,
  resolveUnreadBucket,
  resolveReadBucket,
  type ThreadMembership,
} from '../../src/modules/chat/domain/chatSupervision.js';

const careThread: ThreadMembership = {
  id: 'ct-care',
  kind: 'care',
  clientId: 'client-1',
  counselorId: 'counselor-1',
  supervisorId: null,
};

const supervisionThread: ThreadMembership = {
  id: 'ct-sup',
  kind: 'supervision',
  clientId: 'client-1',
  counselorId: null,
  supervisorId: 'supervisor-1',
};

describe('assertCanMessageInThread — thread giám sát', () => {
  it('client là thành viên của thread giám sát', () => {
    expect(assertCanMessageInThread(supervisionThread, 'client-1')).toBeNull();
  });

  it('supervisor là thành viên của thread giám sát', () => {
    expect(assertCanMessageInThread(supervisionThread, 'supervisor-1')).toBeNull();
  });

  it('người lạ bị chặn ở thread giám sát', () => {
    expect(assertCanMessageInThread(supervisionThread, 'someone-else')).toMatch(
      /không phải thành viên/i,
    );
  });

  it('counselor KHÔNG phải thành viên của thread giám sát', () => {
    expect(assertCanMessageInThread(supervisionThread, 'counselor-1')).toMatch(
      /không phải thành viên/i,
    );
  });

  it('thread chăm sóc: counselor là thành viên', () => {
    expect(assertCanMessageInThread(careThread, 'counselor-1')).toBeNull();
  });

  it('thread chăm sóc: supervisor không phải thành viên', () => {
    expect(assertCanMessageInThread(careThread, 'supervisor-1')).toMatch(/không phải thành viên/i);
  });

  it('client vẫn là thành viên của thread chăm sóc', () => {
    expect(assertCanMessageInThread(careThread, 'client-1')).toBeNull();
  });
});

describe('resolveSenderRole — 3 phía', () => {
  it('client gửi trong thread giám sát → client', () => {
    expect(resolveSenderRole(supervisionThread, 'client-1')).toBe('client');
  });

  it('supervisor gửi trong thread giám sát → supervisor', () => {
    expect(resolveSenderRole(supervisionThread, 'supervisor-1')).toBe('supervisor');
  });

  it('counselor gửi trong thread chăm sóc → counselor', () => {
    expect(resolveSenderRole(careThread, 'counselor-1')).toBe('counselor');
  });

  it('client gửi trong thread chăm sóc → client', () => {
    expect(resolveSenderRole(careThread, 'client-1')).toBe('client');
  });

  it('người không phải thành viên → null', () => {
    expect(resolveSenderRole(careThread, 'stranger')).toBeNull();
  });
});

describe('resolveThreadAccess — thành viên / quan sát', () => {
  it('thành viên thread → member, kể cả khi role là supervisor', () => {
    expect(resolveThreadAccess(supervisionThread, 'supervisor-1', 'supervisor')).toBe('member');
    expect(resolveThreadAccess(careThread, 'counselor-1', 'therapist')).toBe('member');
  });

  it('supervisor không phải thành viên thread chăm sóc → observer (chỉ đọc)', () => {
    expect(resolveThreadAccess(careThread, 'supervisor-9', 'supervisor')).toBe('observer');
  });

  it('admin → observer ở mọi thread', () => {
    expect(resolveThreadAccess(supervisionThread, 'admin-1', 'admin')).toBe('observer');
  });

  it('therapist / client lạ → không có quyền', () => {
    expect(resolveThreadAccess(careThread, 'counselor-2', 'therapist')).toBeNull();
    expect(resolveThreadAccess(careThread, 'client-2', 'client')).toBeNull();
  });
});

describe('callPeersOf — người nhận cuộc gọi', () => {
  it('client gọi trong thread chăm sóc → counselor', () => {
    expect(callPeersOf(careThread, 'client-1')).toEqual(['counselor-1']);
  });

  it('supervisor gọi trong thread giám sát → client', () => {
    expect(callPeersOf(supervisionThread, 'supervisor-1')).toEqual(['client-1']);
  });

  it('người không phải thành viên → không có peer', () => {
    expect(callPeersOf(careThread, 'stranger')).toEqual([]);
  });
});

describe('resolveUnreadBucket — phía nhận unread', () => {
  it('client gửi trong thread giám sát → tăng unread của supervisor', () => {
    expect(resolveUnreadBucket(supervisionThread, 'client-1')).toBe('supervisor');
  });

  it('supervisor gửi trong thread giám sát → tăng unread của client', () => {
    expect(resolveUnreadBucket(supervisionThread, 'supervisor-1')).toBe('client');
  });

  it('client gửi trong thread chăm sóc → tăng unread của counselor', () => {
    expect(resolveUnreadBucket(careThread, 'client-1')).toBe('counselor');
  });

  it('counselor gửi trong thread chăm sóc → tăng unread của client', () => {
    expect(resolveUnreadBucket(careThread, 'counselor-1')).toBe('client');
  });
});

describe('resolveReadBucket — phía reset unread khi ĐỌC', () => {
  it('client đọc → reset client_unread_count', () => {
    expect(resolveReadBucket(careThread, 'client-1')).toBe('client');
  });

  it('counselor đọc → reset counselor_unread_count', () => {
    expect(resolveReadBucket(careThread, 'counselor-1')).toBe('counselor');
  });

  it('supervisor đọc thread GIÁM SÁT → reset counselor_unread_count (không reset client)', () => {
    expect(resolveReadBucket(supervisionThread, 'supervisor-1')).toBe('counselor');
  });

  it('supervisor đọc thread CHĂM SÓC (chỉ quan sát) → null, không reset gì', () => {
    expect(resolveReadBucket(careThread, 'supervisor-1')).toBeNull();
  });

  it('người lạ → null', () => {
    expect(resolveReadBucket(careThread, 'stranger')).toBeNull();
  });
});
