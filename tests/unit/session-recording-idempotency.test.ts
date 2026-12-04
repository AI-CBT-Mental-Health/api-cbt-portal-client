/**
 * Upload bản ghi cuộc gọi — idempotent theo `callId`.
 *
 * Cả 2 đầu (client + bác sĩ) dùng CHUNG 1 `callId` → cùng upload 1 file.
 * Server phải chỉ tạo 1 row `session_recordings` cho mỗi `callId`.
 *
 * RED: chưa có `SessionRecordingService`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/database/db.js';

const mocks = vi.hoisted(() => ({
  selectExisting: vi.fn(),
  merge: vi.fn(),
  insert: vi.fn(),
}));

vi.mock('../../src/modules/audit/application/AuditService.js', () => ({
  AuditService: class {
    record = vi.fn().mockResolvedValue(undefined);
  },
}));

import { SessionRecordingService } from '../../src/modules/session-room/application/sessionRecordingService.js';

function db(): Db {
  const tx = {
    select: () => ({ from: () => ({ where: mocks.selectExisting }) }),
    execute: mocks.merge,
    insert: () => ({ values: mocks.insert }),
  };
  return {
    transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
    select: () => ({ from: () => ({ where: mocks.selectExisting }) }),
    execute: mocks.merge,
    insert: () => ({ values: mocks.insert }),
  } as unknown as Db;
}

const CALL_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.selectExisting.mockResolvedValue([]);
  mocks.merge.mockResolvedValue({ recordset: [] });
  mocks.insert.mockResolvedValue(undefined);
});

describe('SessionRecordingService.save', () => {
  it('insert bản ghi mới khi callId chưa tồn tại', async () => {
    const service = new SessionRecordingService(db());
    const result = await service.save({
      roomId: 'room-1',
      callId: CALL_ID,
      uploadedBy: 'user-1',
      mime: 'audio/webm',
      durationSeconds: 42,
      audio: Buffer.from('audio'),
    });

    expect(result.created).toBe(true);
    expect(result.id).toBeTruthy();
    expect(mocks.insert).toHaveBeenCalledTimes(1);
  });

  it('trả về bản ghi cũ khi callId đã tồn tại (không insert lần 2)', async () => {
    mocks.selectExisting.mockResolvedValue([
      { id: 'rec-existing', durationSeconds: 99, mime: 'audio/webm' },
    ]);

    const service = new SessionRecordingService(db());
    const result = await service.save({
      roomId: 'room-1',
      callId: CALL_ID,
      uploadedBy: 'user-2',
      mime: 'audio/webm',
      durationSeconds: 42,
      audio: Buffer.from('audio'),
    });

    expect(result.created).toBe(false);
    expect(result.id).toBe('rec-existing');
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('dùng MERGE để chống insert trùng khi 2 request chạy đồng thời', async () => {
    const service = new SessionRecordingService(db());
    await service.save({
      roomId: 'room-1',
      callId: CALL_ID,
      uploadedBy: 'user-1',
      mime: 'audio/webm',
      durationSeconds: 42,
      audio: Buffer.from('audio'),
    });

    // MERGE là cơ chế duy nhất đảm bảo atomicity khi 2 peer upload song song.
    expect(mocks.merge).toHaveBeenCalledTimes(1);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('MERGE trả về id của bản ghi đã tồn tại (không tạo bản ghi thứ 2)', async () => {
    mocks.merge.mockResolvedValue({ recordset: [{ id: 'rec-merged', isNew: false }] });

    const service = new SessionRecordingService(db());
    const result = await service.save({
      roomId: 'room-1',
      callId: CALL_ID,
      uploadedBy: 'user-1',
      mime: 'audio/webm',
      durationSeconds: 42,
      audio: Buffer.from('audio'),
    });

    expect(result.id).toBe('rec-merged');
    expect(result.created).toBe(false);
  });

  it('MERGE báo đã tạo mới → created=true', async () => {
    mocks.merge.mockResolvedValue({ recordset: [{ id: 'rec-new', isNew: true }] });

    const service = new SessionRecordingService(db());
    const result = await service.save({
      roomId: 'room-1',
      callId: CALL_ID,
      uploadedBy: 'user-1',
      mime: 'audio/webm',
      durationSeconds: 42,
      audio: Buffer.from('audio'),
    });

    expect(result.id).toBe('rec-new');
    expect(result.created).toBe(true);
  });
});
