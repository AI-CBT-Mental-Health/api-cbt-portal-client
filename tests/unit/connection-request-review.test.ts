/**
 * Luật duyệt của Supervisor (Phase D) — thuần, không cần DB.
 *
 * Bối cảnh: trước Phase D, bác sĩ tự `accept` yêu cầu của client. Việc gán
 * bệnh nhân cho bác sĩ là việc chuyên nghiệp — cần người đủ chuyên môn để
 * quyết định, không phải bác sĩ tự chọn. Nay supervisor giữ vai trò duyệt.
 *
 * Ba lớp rule được test ở đây:
 *  1. `assertCanSupervisorReview` — ai được duyệt, duyệt được cái gì, chỉ 1 lần.
 *  2. `assertCanClientAcceptSuggestion` / `assertCanClientRejectSuggestion` —
 *     client xác nhận / từ chối đề xuất của supervisor.
 *  3. `assertCounselorCannotSelfAccept` — chặn đường cũ.
 */
import { describe, expect, it } from 'vitest';

import {
  assertCanClientAcceptSuggestion,
  assertCanClientRejectSuggestion,
  assertCanSupervisorReview,
  assertCounselorCannotSelfAccept,
  type ConnectionRequestLike,
} from '../../src/modules/connection-requests/domain/connectionRequestService.js';

const supervisor = { id: 'sup-1', role: 'supervisor' as const };
const admin = { id: 'admin-1', role: 'admin' as const };
const therapist = { id: 'ther-1', role: 'therapist' as const };
const client = { id: 'client-1', role: 'client' as const };

function makeRequest(overrides: Partial<ConnectionRequestLike> = {}): ConnectionRequestLike {
  return {
    id: 'cr-1',
    clientId: 'client-1',
    counselorId: 'ther-1',
    status: 'pending',
    origin: 'client',
    reviewedBy: null,
    reviewedAt: null,
    ...overrides,
  };
}

describe('assertCanSupervisorReview', () => {
  it('supervisor được duyệt request pending chưa review', () => {
    expect(assertCanSupervisorReview(makeRequest(), supervisor)).toBeNull();
  });

  it('admin cũng được duyệt', () => {
    expect(assertCanSupervisorReview(makeRequest(), admin)).toBeNull();
  });

  it('therapist KHÔNG được duyệt', () => {
    const err = assertCanSupervisorReview(makeRequest(), therapist);
    expect(err).toBeTruthy();
    expect(err).toContain('giám sát viên');
  });

  it('client KHÔNG được duyệt', () => {
    expect(assertCanSupervisorReview(makeRequest(), client)).toBeTruthy();
  });

  it('chặn duyệt request đã approved', () => {
    const err = assertCanSupervisorReview(makeRequest({ status: 'approved' }), supervisor);
    expect(err).toBeTruthy();
    expect(err).toContain('approved');
  });

  it('chặn duyệt request đã declined', () => {
    expect(
      assertCanSupervisorReview(makeRequest({ status: 'declined' }), supervisor),
    ).toBeTruthy();
  });

  it('chặn duyệt request awaiting_client', () => {
    expect(
      assertCanSupervisorReview(makeRequest({ status: 'awaiting_client' }), supervisor),
    ).toBeTruthy();
  });

  it('chặn duyệt lần 2 khi đã có reviewed_at', () => {
    const err = assertCanSupervisorReview(
      makeRequest({ reviewedAt: '2026-10-24T10:00:00.000Z', reviewedBy: 'sup-1' }),
      supervisor,
    );
    expect(err).toBeTruthy();
    expect(err).toContain('một lần');
  });

  it('request không có reviewed_at vẫn duyệt được', () => {
    const req = makeRequest({ reviewedAt: undefined, reviewedBy: undefined });
    expect(assertCanSupervisorReview(req, supervisor)).toBeNull();
  });
});

describe('assertCanClientAcceptSuggestion', () => {
  it('client sở hữu request được xác nhận đề xuất', () => {
    const req = makeRequest({ status: 'awaiting_client', origin: 'supervisor' });
    expect(assertCanClientAcceptSuggestion(req, 'client-1')).toBeNull();
  });

  it('client khác không được xác nhận', () => {
    const req = makeRequest({ status: 'awaiting_client', origin: 'supervisor' });
    expect(assertCanClientAcceptSuggestion(req, 'client-2')).toBeTruthy();
  });

  it('chặn xác nhận khi request không phải đề xuất của supervisor', () => {
    const req = makeRequest({ status: 'awaiting_client', origin: 'client' });
    const err = assertCanClientAcceptSuggestion(req, 'client-1');
    expect(err).toBeTruthy();
    expect(err).toContain('giám sát viên');
  });

  it('chặn xác nhận khi status khác awaiting_client', () => {
    const req = makeRequest({ status: 'pending', origin: 'supervisor' });
    expect(assertCanClientAcceptSuggestion(req, 'client-1')).toBeTruthy();
  });
});

describe('assertCanClientRejectSuggestion', () => {
  it('client được từ chối đề xuất của supervisor', () => {
    const req = makeRequest({ status: 'awaiting_client', origin: 'supervisor' });
    expect(assertCanClientRejectSuggestion(req, 'client-1')).toBeNull();
  });

  it('chặn từ chối khi status khác awaiting_client', () => {
    const req = makeRequest({ status: 'pending', origin: 'supervisor' });
    expect(assertCanClientRejectSuggestion(req, 'client-1')).toBeTruthy();
  });

  it('client khác không được từ chối', () => {
    const req = makeRequest({ status: 'awaiting_client', origin: 'supervisor' });
    expect(assertCanClientRejectSuggestion(req, 'client-2')).toBeTruthy();
  });
});

describe('assertCounselorCannotSelfAccept', () => {
  it('therapist bị chặn', () => {
    const err = assertCounselorCannotSelfAccept('therapist');
    expect(err).toBeTruthy();
    expect(err).toContain('giám sát viên');
  });

  it('supervisor và admin không bị chặn', () => {
    expect(assertCounselorCannotSelfAccept('supervisor')).toBeNull();
    expect(assertCounselorCannotSelfAccept('admin')).toBeNull();
  });
});
