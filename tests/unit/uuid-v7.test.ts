import { describe, expect, it } from 'vitest';
import { isUuidV7, seedUserId, uuidV7 } from '../../src/core/uuidV7.js';

describe('user UUID v7', () => {
  it('uses RFC 9562 version and variant and current Unix milliseconds', () => {
    const start = Date.now();
    const ids = Array.from({ length: 1000 }, () => uuidV7());
    expect(new Set(ids).size).toBe(1000);
    for (const id of ids) {
      expect(isUuidV7(id)).toBe(true);
      const timestamp = Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);
      expect(timestamp).toBeGreaterThanOrEqual(start);
      expect(timestamp).toBeLessThanOrEqual(Date.now());
    }
  });
  it('keeps fixture identities stable and already migrated IDs unchanged', () => {
    expect(seedUserId('seed-t-001')).toBe(seedUserId('seed-t-001'));
    expect(seedUserId('seed-t-001')).not.toBe(seedUserId('seed-user-c-001'));
    expect(isUuidV7(seedUserId('demo-admin'))).toBe(true);
    expect(seedUserId(seedUserId('demo-admin'))).toBe(seedUserId('demo-admin'));
  });
});
