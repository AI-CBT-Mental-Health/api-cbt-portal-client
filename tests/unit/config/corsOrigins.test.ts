/**
 * CORS origin resolution — dev loopback origins phải được allow TƯỜNG MINH.
 *
 * Bối cảnh: FE Vite chạy ở `http://127.0.0.1:5173` (hoặc `http://localhost:5173`)
 * — hai origin KHÁC NHAU theo RFC 6454 (host khác nhau dù cùng port). Chỉ
 * whitelist một trong hai sẽ khiến request của FE bị chặn CORS tùy cách
 * browser resolve host (Chrome hay dùng `127.0.0.1`, Safari hay dùng
 * `localhost`). Vì vậy cả hai phải được allow TƯỜNG MINH ở môi trường dev.
 *
 * Ràng buộc quan trọng:
 * - **Production KHÔNG được tự động thêm** origin dev — chỉ dùng đúng
 *   `CORS_ORIGINS` được cấu hình (reverse proxy / domain thật).
 * - HTTP (Express `cors`) và WebSocket (Socket.IO) phải dùng CHUNG một
 *   danh sách, nếu không sẽ lệch nhau và socket bị chặn.
 *
 * Chạy: npx vitest run tests/unit/config/corsOrigins.test.ts
 */
import { describe, expect, it } from 'vitest';
import { resolveCorsOrigins, isOriginAllowed, DEV_LOOPBACK_ORIGINS } from '../../../src/config/cors.js';

describe('resolveCorsOrigins', () => {
  it('luôn allow cả localhost:5173 và 127.0.0.1:5173 ở non-production', () => {
    const origins = resolveCorsOrigins('http://localhost:5174', { isProduction: false });
    expect(origins).toContain('http://localhost:5173');
    expect(origins).toContain('http://127.0.0.1:5173');
  });

  it('giữ nguyên origin đã cấu hình và bỏ qua origin rỗng', () => {
    const origins = resolveCorsOrigins(' http://app.example.com , ,http://localhost:5173', {
      isProduction: false,
    });
    expect(origins).toContain('http://app.example.com');
    expect(origins).not.toContain('');
    expect(origins).not.toContain('http://localhost:5173,');
  });

  it('không thêm origin dev trong production', () => {
    const origins = resolveCorsOrigins('https://mind.vn', { isProduction: true });
    expect(origins).toEqual(['https://mind.vn']);
    expect(origins).not.toContain('http://localhost:5173');
    expect(origins).not.toContain('http://127.0.0.1:5173');
  });

  it('production vẫn tôn trọng wildcard nếu được cấu hình', () => {
    const origins = resolveCorsOrigins('*', { isProduction: true });
    expect(origins).toContain('*');
    expect(origins).not.toContain('http://localhost:5173');
  });

  it('bỏ trùng lặp — cùng một origin chỉ xuất hiện một lần', () => {
    const origins = resolveCorsOrigins('http://localhost:5173,http://127.0.0.1:5173', {
      isProduction: false,
    });
    const loopbackCount = origins.filter((origin) => origin === 'http://localhost:5173').length;
    expect(loopbackCount).toBe(1);
    expect(new Set(origins).size).toBe(origins.length);
  });

  it('không sinh trùng khi CORS_ORIGINS rỗng', () => {
    const origins = resolveCorsOrigins('', { isProduction: false });
    expect(origins).toContain('http://localhost:5173');
    expect(new Set(origins).size).toBe(origins.length);
  });
});

describe('isOriginAllowed', () => {
  it('cho phép origin dev tương đương 127.0.0.1 và localhost', () => {
    const origins = resolveCorsOrigins('', { isProduction: false });
    expect(isOriginAllowed(origins, 'http://localhost:5173')).toBe(true);
    expect(isOriginAllowed(origins, 'http://127.0.0.1:5173')).toBe(true);
  });

  it('từ chối origin lạ', () => {
    const origins = resolveCorsOrigins('', { isProduction: false });
    expect(isOriginAllowed(origins, 'https://evil.example.com')).toBe(false);
    expect(isOriginAllowed(origins, 'http://localhost:5174')).toBe(false);
  });

  it('production chỉ cho phép origin đã cấu hình', () => {
    const origins = resolveCorsOrigins('https://mind.vn', { isProduction: true });
    expect(isOriginAllowed(origins, 'https://mind.vn')).toBe(true);
    expect(isOriginAllowed(origins, 'http://localhost:5173')).toBe(false);
    expect(isOriginAllowed(origins, 'http://127.0.0.1:5173')).toBe(false);
  });

  it('wildcard cho phép mọi origin', () => {
    const origins = resolveCorsOrigins('*', { isProduction: true });
    expect(isOriginAllowed(origins, 'https://anything.example.com')).toBe(true);
  });
});

describe('DEV_LOOPBACK_ORIGINS', () => {
  it('chứa cả hai dạng host của Vite dev server', () => {
    expect(DEV_LOOPBACK_ORIGINS).toContain('http://localhost:5173');
    expect(DEV_LOOPBACK_ORIGINS).toContain('http://127.0.0.1:5173');
  });
});
