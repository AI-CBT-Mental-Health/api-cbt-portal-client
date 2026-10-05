/**
 * Token service — JWT access token + opaque refresh token.
 *
 * Access token: JWT ngan han (15m), chua id/email/role.
 * Refresh token: chuoi ngau nhien luu trong DB (chi luu hash SHA-256),
 * co the thu hoi. KHONG dua refresh token vao JWT de revoke duoc.
 */
import { createHash, randomBytes } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../../../config/env.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import type { Role } from '../../../config/constants.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: Role;
  fullName: string;
}

const ISSUER = 'cbt-portal-api';
const AUDIENCE = 'cbt-portal-client';

/** Tao access token. Thoi han lay tu env (mac dinh 15m). */
export function signAccessToken(payload: AccessTokenPayload): string {
  const options: SignOptions = {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
    issuer: ISSUER,
    audience: AUDIENCE,
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, options);
}

/** Xac thuc access token. Tra payload, hoac null neu invalid, throw neu het han. */
export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (typeof decoded === 'string') return null;
    return {
      sub: String(decoded.sub),
      email: String(decoded.email),
      role: decoded.role as Role,
      fullName: String(decoded.fullName),
    };
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError(ERROR_CODES.TOKEN_EXPIRED);
    }
    return null;
  }
}

/** Tao refresh token dang goc (chua bao gio luu). */
export function generateRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

/** Hash refresh token de luu trong DB. SHA-256 du vi token da ngau nhien 384 bit. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** So sanh hash theo thoi gian hang — tranh timing attack. */
export function verifyRefreshToken(token: string, storedHash: string): boolean {
  const candidate = hashRefreshToken(token);
  if (candidate.length !== storedHash.length) return false;
  let mismatch = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    mismatch |= candidate.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return mismatch === 0;
}

/** Tinh thoi han refresh token thanh Date tu env (vd "7d"). */
export function refreshTokenExpiry(): Date {
  const ms = durationToMs(env.JWT_REFRESH_EXPIRES_IN) ?? 7 * 24 * 60 * 60 * 1000;
  return new Date(Date.now() + ms);
}

/**
 * Doi chuoi thoi han jwt-style ("15m", "7d", "1h") sang milliseconds.
 * Tra null neu khong parse duoc.
 */
export function durationToMs(value: string): number | null {
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2] as 's' | 'm' | 'h' | 'd';
  const unitMs =
    unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return amount * unitMs;
}

/** Thoi han access token tinh ra ms, dung cho `maxAge` cua cookie. */
export function accessTokenMaxAgeMs(): number {
  return durationToMs(env.JWT_ACCESS_EXPIRES_IN) ?? 15 * 60 * 1000;
}
