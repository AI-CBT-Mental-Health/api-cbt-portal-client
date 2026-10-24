/**
 * Phase D — rule chặn bác sĩ tự nhận (claim) bệnh nhân.
 *
 * Bối cảnh: trước Phase D, bác sĩ tự `accept` yêu cầu kết nối và tự
 * `claim` bệnh nhân chưa có counselor. Việc gán bệnh nhân là bài toán của
 * giám sát viên — bác sĩ tự quyết thì kênh duyệt bị vô hiệu hoàn toàn.
 *
 * Rule ở đây thuần, không cần DB.
 */
import { describe, expect, it } from 'vitest';

import {
  assertCounselorCannotClaim,
  type ClaimActorRole,
} from '../../src/modules/clients/domain/clientsRules.js';

describe('assertCounselorCannotClaim', () => {
  it('therapist bị chặn', () => {
    const err = assertCounselorCannotClaim('therapist');
    expect(err).toBeTruthy();
    expect(err).toContain('giám sát viên');
  });

  it('supervisor và admin không bị chặn', () => {
    expect(assertCounselorCannotClaim('supervisor')).toBeNull();
    expect(assertCounselorCannotClaim('admin')).toBeNull();
  });

  it('client không bị chặn (client không đi qua flow claim)', () => {
    expect(assertCounselorCannotClaim('client')).toBeNull();
  });

  it('mọi role trừ therapist đều được phép', () => {
    const roles: ClaimActorRole[] = ['client', 'supervisor', 'admin'];
    for (const role of roles) {
      expect(assertCounselorCannotClaim(role)).toBeNull();
    }
  });
});
