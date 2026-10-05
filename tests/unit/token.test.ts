/**
 * Token service — JWT access + opaque refresh.
 *
 * Trong ky bao mat: refresh token CHI luu hash SHA-256, so sanh theo
 * thoi gian hang. Token het han phai throw AppError(TOKEN_EXPIRED)
 * chu khong phai tra null — middleware can phan biet 401 vi het han
 * voi 401 vi token hong.
 */
import { describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import {
  generateRefreshToken,
  hashRefreshToken,
  refreshTokenExpiry,
  signAccessToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../../src/modules/auth/domain/token.js';
import { AppError, ERROR_CODES } from '../../src/core/errors/AppError.js';

const payload = {
  sub: 'u-1',
  email: 'client@cbt.vn',
  role: 'client' as const,
  fullName: 'Nguyen Van A',
};

describe('signAccessToken / verifyAccessToken', () => {
  it('ky va xac thuc thanh cong', () => {
    const decoded = verifyAccessToken(signAccessToken(payload));
    expect(decoded).toEqual(payload);
  });

  it('chua issuer/audience', () => {
    const token = signAccessToken(payload);
    const raw = jwt.decode(token) as { iss: string; aud: string };
    expect(raw.iss).toBe('cbt-portal-api');
    expect(raw.aud).toBe('cbt-portal-client');
  });

  it('token ky bang secret khac -> null', () => {
    const forged = jwt.sign(payload, 'secret-khac-khac-khac-khac-0123456789abcdef', {
      issuer: 'cbt-portal-api',
      audience: 'cbt-portal-client',
    });
    expect(verifyAccessToken(forged)).toBeNull();
  });

  it('token sai issuer -> null', () => {
    const wrongIssuer = jwt.sign(payload, process.env.JWT_ACCESS_SECRET!, {
      issuer: 'khac',
      audience: 'cbt-portal-client',
    });
    expect(verifyAccessToken(wrongIssuer)).toBeNull();
  });

  it('chuoi bat ky -> null', () => {
    expect(verifyAccessToken('khong-phai-token')).toBeNull();
  });

  it('token het han -> throw AppError TOKEN_EXPIRED (khong phai null)', () => {
    const expired = jwt.sign(payload, process.env.JWT_ACCESS_SECRET!, {
      issuer: 'cbt-portal-api',
      audience: 'cbt-portal-client',
      expiresIn: '-1s',
    });
    expect(() => verifyAccessToken(expired)).toThrow(AppError);
    try {
      verifyAccessToken(expired);
    } catch (error) {
      expect((error as AppError).code).toBe(ERROR_CODES.TOKEN_EXPIRED);
    }
  });
});

describe('generateRefreshToken', () => {
  it('sinh chuoi dai, url-safe, khong trung nhau', () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(48);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('hashRefreshToken', () => {
  it('SHA-256 hex 64 ky tu', () => {
    expect(hashRefreshToken('abc')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('cung input -> cung hash (deterministic de tra cu DB)', () => {
    expect(hashRefreshToken('abc')).toBe(hashRefreshToken('abc'));
  });

  it('khac input -> khac hash', () => {
    expect(hashRefreshToken('abc')).not.toBe(hashRefreshToken('abd'));
  });
});

describe('verifyRefreshToken — so sanh thoi gian hang', () => {
  it('hash khop -> true', () => {
    expect(verifyRefreshToken('token-123', hashRefreshToken('token-123'))).toBe(true);
  });

  it('hash khong khop -> false', () => {
    expect(verifyRefreshToken('token-123', hashRefreshToken('token-456'))).toBe(false);
  });

  it('do dai khac -> false ngay (khong so sanh ky tu)', () => {
    expect(verifyRefreshToken('token-123', 'ngan')).toBe(false);
  });

  it('stored hash rong -> false', () => {
    expect(verifyRefreshToken('token-123', '')).toBe(false);
  });
});

describe('refreshTokenExpiry', () => {
  it('tra ve Date tu trong tuong lai', () => {
    expect(refreshTokenExpiry().getTime()).toBeGreaterThan(Date.now());
  });

  it('dung so gio env (mac dinh 7 ngay ~ 1.7e9 ms)', () => {
    const delta = refreshTokenExpiry().getTime() - Date.now();
    expect(delta).toBeGreaterThan(6.9 * 24 * 3600 * 1000);
    expect(delta).toBeLessThan(7.1 * 24 * 3600 * 1000);
  });
});
