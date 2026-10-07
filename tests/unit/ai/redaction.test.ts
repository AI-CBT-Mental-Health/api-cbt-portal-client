/**
 * PII redaction — đảm bảo email, phone, ID, tên riêng tiếng Việt bị che trước
 * khi gửi cho provider LLM.
 *
 * QUAN TRỌNG: Nếu test này fail, dữ liệu người dùng có thể rò rỉ ra ngoài.
 */
import { describe, expect, it } from 'vitest';
import { countRedactions, redactPii } from '../../../src/modules/ai/domain/redaction.js';

describe('redactPii - email', () => {
  it('che email thành [EMAIL]', () => {
    expect(redactPii('Liên hệ nguyen.a@example.com để biết thêm')).toBe(
      'Liên hệ [EMAIL] để biết thêm',
    );
  });

  it('che nhiều email', () => {
    expect(redactPii('a@x.com và b@y.org')).toBe('[EMAIL] và [EMAIL]');
  });
});

describe('redactPii - phone VN', () => {
  it('che SĐT bắt đầu bằng 0 (10 số)', () => {
    expect(redactPii('Gọi 0912345678 để được tư vấn')).toContain('[PHONE]');
  });

  it('che SĐT bắt đầu bằng +84', () => {
    expect(redactPii('Liên hệ +84 912 345 678 nhé')).toContain('[PHONE]');
  });
});

describe('redactPii - CCCD/CMND', () => {
  it('che số CCCD 9 số', () => {
    expect(redactPii('CCCD 123456789 còn hạn')).toContain('[ID]');
  });

  it('che số CMND 12 số', () => {
    expect(redactPii('Số CMND: 123456789012')).toContain('[ID]');
  });
});

describe('redactPii - URL', () => {
  it('che URL http', () => {
    expect(redactPii('Xem https://example.com/path nhé')).toContain('[URL]');
  });
});

describe('redactPii - tên tiếng Việt', () => {
  it('che tên họ Nguyễn', () => {
    expect(redactPii('Anh Nguyễn Văn A giúp tôi')).toContain('[NAME]');
  });

  it('che tên họ Trần', () => {
    expect(redactPii('Chị Trần Thị B nói rằng')).toContain('[NAME]');
  });
});

describe('redactPii - giữ nguyên văn CBT', () => {
  it('không che từ thường (chỉ che entity)', () => {
    const text = 'Tôi cảm thấy buồn và mất ngủ triền miên';
    expect(redactPii(text)).toBe(text);
  });

  it('không che text trống', () => {
    expect(redactPii('')).toBe('');
  });
});

describe('countRedactions', () => {
  it('đếm chính xác từng loại entity', () => {
    const stats = countRedactions(
      'Email a@x.com, SĐT 0912345678, CCCD 123456789, tên Nguyễn Văn A',
    );
    expect(stats.email).toBe(1);
    expect(stats.phone).toBeGreaterThanOrEqual(1);
    expect(stats.id).toBeGreaterThanOrEqual(1);
    expect(stats.name).toBeGreaterThanOrEqual(1);
  });

  it('trả về 0 entity khi text rỗng', () => {
    expect(countRedactions('')).toEqual({ email: 0, phone: 0, id: 0, url: 0, name: 0 });
  });
});

describe('redactPii - idempotency', () => {
  it('chạy 2 lần cùng cho ra kết quả', () => {
    const text = 'Liên hệ a@x.com hoặc 0912345678';
    expect(redactPii(redactPii(text))).toBe(redactPii(text));
  });
});