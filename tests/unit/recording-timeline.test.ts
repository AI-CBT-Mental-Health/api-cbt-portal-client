/**
 * Recording idempotency — hàm thuần + service, không cần DB thật cho phần
 * quy tắc chọn bản ghi.
 *
 * RED: file này chưa có implementation.
 */
import { describe, expect, it } from 'vitest';

import {
  RECORDING_MESSAGE_ID_PREFIX,
  selectCanonicalRecording,
  type RecordingCandidate,
} from '../../src/modules/chat/domain/recordingTimeline.js';

function candidate(overrides: Partial<RecordingCandidate> & { id: string }): RecordingCandidate {
  return {
    callId: 'call-1',
    durationSeconds: 10,
    mime: 'audio/webm',
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('selectCanonicalRecording', () => {
  it('giữ 1 bản ghi duy nhất khi chỉ có 1 candidate', () => {
    const picked = selectCanonicalRecording([candidate({ id: 'rec-1' })]);
    expect(picked).toEqual(candidate({ id: 'rec-1' }));
  });

  it('dedupe theo callId — chọn bản ghi dài nhất', () => {
    const picked = selectCanonicalRecording([
      candidate({ id: 'rec-short', durationSeconds: 5 }),
      candidate({ id: 'rec-long', durationSeconds: 60 }),
      candidate({ id: 'rec-mid', durationSeconds: 30 }),
    ]);
    expect(picked?.id).toBe('rec-long');
  });

  it('tie thời lượng → chọn deterministic theo id tăng dần', () => {
    const picked = selectCanonicalRecording([
      candidate({ id: 'rec-b' }),
      candidate({ id: 'rec-a' }),
    ]);
    expect(picked?.id).toBe('rec-a');
  });

  it('không trộn candidate của 2 callId khác nhau', () => {
    const picked = selectCanonicalRecording([
      candidate({ id: 'rec-1', callId: 'call-1', durationSeconds: 5 }),
      candidate({ id: 'rec-2', callId: 'call-2', durationSeconds: 900 }),
    ]);
    expect(picked?.id).toBe('rec-2');
  });

  it('mảng rỗng → null', () => {
    expect(selectCanonicalRecording([])).toBeNull();
  });
});

describe('RECORDING_MESSAGE_ID_PREFIX', () => {
  it('id ổn định theo recording id', () => {
    expect(`${RECORDING_MESSAGE_ID_PREFIX}rec-1`).toBe('call-recording-rec-1');
  });
});
