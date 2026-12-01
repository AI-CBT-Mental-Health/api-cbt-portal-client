import { createHash, randomBytes } from 'node:crypto';

/** RFC 9562 UUID version 7: 48-bit Unix milliseconds, version 7, variant 10. */
function encodeUuidV7(bytes: Buffer, timestamp: number): string {
  bytes.writeUIntBE(timestamp, 0, 6);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function uuidV7(): string {
  return encodeUuidV7(randomBytes(16), Date.now());
}

/** Stable fixture IDs make seed reruns idempotent and match migrated legacy seed users. */
export function seedUserId(legacyId: string): string {
  if (isUuidV7(legacyId)) return legacyId;
  return encodeUuidV7(
    createHash('sha256').update(`cbt:user:v7:${legacyId}`).digest().subarray(0, 16),
    Date.UTC(2026, 0, 1),
  );
}

export function isUuidV7(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
