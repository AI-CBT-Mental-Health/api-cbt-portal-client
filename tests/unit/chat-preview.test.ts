/**
 * Preview tin nhắn cuối — hàm thuần, không cần DB.
 */
import { describe, expect, it } from 'vitest';

import {
  buildLastMessagePreview,
  ENCRYPTED_PREVIEW_LABEL,
  LAST_MESSAGE_PREVIEW_MAX_LENGTH,
} from '../../src/modules/chat/domain/chatPreview.js';

describe('buildLastMessagePreview', () => {
  it('hides voice metadata in the thread list', () => {
    expect(
      buildLastMessagePreview({
        body: JSON.stringify({ type: 'voice', version: 1, id: 'file-1' }),
      }),
    ).toBe('Tin nhắn thoại');
  });
  it('body ngắn → trả nguyên (trim)', () => {
    expect(buildLastMessagePreview({ body: '  Chào bác sĩ  ' })).toBe('Chào bác sĩ');
  });

  it('body rỗng → null (FE hiện "Chưa có tin nhắn")', () => {
    expect(buildLastMessagePreview({ body: '   ' })).toBeNull();
    expect(buildLastMessagePreview({ body: null })).toBeNull();
    expect(buildLastMessagePreview({})).toBeNull();
  });

  it('body dài hơn 80 ký tự → cắt + " […]"', () => {
    const body = 'a'.repeat(200);
    const preview = buildLastMessagePreview({ body })!;
    expect(preview).toBe('a'.repeat(LAST_MESSAGE_PREVIEW_MAX_LENGTH) + ' […]');
  });

  it('body đúng 80 ký tự → không cắt', () => {
    const body = 'b'.repeat(80);
    expect(buildLastMessagePreview({ body })).toBe(body);
  });

  it('tin mã hoá (có ciphertext) → "Tin nhắn mã hoá"', () => {
    const preview = buildLastMessagePreview({
      body: null,
      ciphertext: Buffer.from('cipher'),
    });
    expect(preview).toBe(ENCRYPTED_PREVIEW_LABEL);
  });
});
