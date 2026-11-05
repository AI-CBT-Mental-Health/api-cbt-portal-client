/**
 * Presence store (in-memory) — đếm socket theo user.
 *
 * Không cần DB: store là `Map` thuần trong RAM.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  getPresence,
  isOnline,
  markOffline,
  markOnline,
  resetPresence,
} from '../../src/modules/chat/infrastructure/presenceStore.js';

describe('presenceStore', () => {
  beforeEach(() => {
    resetPresence();
  });

  it('user chưa từng online → offline, lastSeenAt null', () => {
    expect(isOnline('u1')).toBe(false);
    expect(getPresence('u1')).toEqual({ online: false, lastSeenAt: null });
  });

  it('markOnline → online, lastSeenAt là ISO string', () => {
    markOnline('u1');
    const snapshot = getPresence('u1');
    expect(snapshot.online).toBe(true);
    expect(typeof snapshot.lastSeenAt).toBe('string');
    expect(Number.isNaN(Date.parse(snapshot.lastSeenAt!))).toBe(false);
  });

  it('nhiều socket của cùng 1 user → chỉ offline khi socket cuối cùng đóng', () => {
    markOnline('u1');
    markOnline('u1');
    markOffline('u1');
    expect(isOnline('u1')).toBe(true);
    markOffline('u1');
    expect(isOnline('u1')).toBe(false);
  });

  it('sau khi offline vẫn giữ lastSeenAt để FE hiện "Hoạt động X phút trước"', () => {
    markOnline('u1');
    markOffline('u1');
    const snapshot = getPresence('u1');
    expect(snapshot.online).toBe(false);
    expect(snapshot.lastSeenAt).not.toBeNull();
  });

  it('markOffline với user chưa từng online → không throw', () => {
    expect(() => markOffline('ghost')).not.toThrow();
    expect(isOnline('ghost')).toBe(false);
  });

  it('resetPresence xoá toàn bộ state', () => {
    markOnline('u1');
    resetPresence();
    expect(isOnline('u1')).toBe(false);
  });
});
