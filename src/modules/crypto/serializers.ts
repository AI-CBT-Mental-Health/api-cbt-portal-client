/**
 * @file serializers — encoding helpers shared between BE scripts and (optionally) FE.
 *
 * Tách riêng để verify-phase8.ts không phải duplicate logic với FE cryptoClient.
 * Production code không nên import từ đây (FE dùng cryptoClient.js).
 */

/** Uint8Array -> base64 string. */
export function bytesToBase64(bytes: Uint8Array | Buffer): string {
  return Buffer.from(bytes).toString('base64');
}

/** base64 string -> Uint8Array. */
export function base64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/** SHA256 hex (8-char prefix) — dùng cho fingerprint. */
import { createHash } from 'node:crypto';
export function fingerprintHex(buf: Uint8Array | Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 16);
}
