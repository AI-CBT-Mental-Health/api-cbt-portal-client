import { describe, expect, it, vi } from 'vitest';
import { TherapySessionService } from '../../../src/modules/therapy-sessions/application/TherapySessionService.js';
import { TreatmentService } from '../../../src/modules/treatment/application/TreatmentService.js';
import type { Db } from '../../../src/database/db.js';

function database(results: unknown[][]) {
  const where = vi.fn();
  for (const rows of results) where.mockResolvedValueOnce(rows);
  const updateWhere = vi.fn().mockResolvedValue([]);
  const set = vi.fn(() => ({ where: updateWhere }));
  const db = { select: vi.fn(() => ({ from: () => ({ where }) })), update: vi.fn(() => ({ set })) };
  return { db: db as unknown as Db, set };
}
const input = {
  clientId: 'client',
  counselorId: 'therapist',
  courseId: 'course',
  sessionNumber: 1,
};

describe('Chương trình phải được client xác nhận trước khi đặt lịch', () => {
  it('chặn lịch không có chương trình', async () => {
    const { db } = database([]);
    await expect(
      new TherapySessionService(db).assertEnrollment({ ...input, courseId: null }),
    ).rejects.toMatchObject({ status: 422 });
  });
  it('chặn lịch nếu không có ghi danh active của đúng therapist', async () => {
    const { db } = database([[]]);
    await expect(new TherapySessionService(db).assertEnrollment(input)).rejects.toMatchObject({
      status: 422,
    });
  });
  it('chặn số buổi không thuộc chương trình', async () => {
    const { db } = database([[{ id: 'enrollment' }], []]);
    await expect(new TherapySessionService(db).assertEnrollment(input)).rejects.toMatchObject({
      status: 422,
    });
  });
  it('cho phép ghi danh active và số buổi hợp lệ', async () => {
    const { db } = database([[{ id: 'enrollment' }], [{ id: 'lesson' }]]);
    await expect(new TherapySessionService(db).assertEnrollment(input)).resolves.toBeUndefined();
  });
  it('không cho xác nhận lời mời của client khác', async () => {
    const { db, set } = database([[]]);
    await expect(
      new TreatmentService(db).acceptEnrollment('invitation', 'other'),
    ).rejects.toMatchObject({ status: 404 });
    expect(set).not.toHaveBeenCalled();
  });
  it('xác nhận chuyển pending thành active và lưu thời điểm bắt đầu', async () => {
    const { db, set } = database([
      [{ id: 'invitation', status: 'pending' }],
      [{ id: 'invitation', status: 'active' }],
    ]);
    await expect(
      new TreatmentService(db).acceptEnrollment('invitation', 'client'),
    ).resolves.toMatchObject({ status: 'active' });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'active', startedAt: expect.any(String) }),
    );
  });
});
