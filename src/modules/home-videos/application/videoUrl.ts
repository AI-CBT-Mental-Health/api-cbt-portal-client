/**
 * Parse YouTube / Vimeo URL → embed URL + (optional) thumbnail URL.
 *
 * Lý do có helper này:
 *  - Admin paste URL rất đa dạng: youtube.com/watch?v=ID, youtu.be/ID,
 *    youtube.com/shorts/ID, youtube.com/embed/ID, vimeo.com/12345,
 *    player.vimeo.com/video/12345, ...
 *  - FE KHÔNG ĐƯỢC tự parse — chỉ nhận `embedUrl` chuẩn do server trả về,
 *    paste thẳng vào `src` của `<iframe>`. Tránh nguy cơ admin (hoặc kẻ
 *    tấn công) tiêm HTML/JS qua `src` raw.
 *  - Với YouTube, thumbnail lấy từ
 *    https://img.youtube.com/vi/<ID>/maxresdefault.jpg — tiết kiệm 1 lần
 *    upload poster cho admin.
 */

const YT_ID_REGEX = /^[A-Za-z0-9_-]{6,20}$/;
const VIMEO_ID_REGEX = /^\d{6,12}$/;

/** Lấy YouTube video ID từ nhiều dạng URL. Trả về null nếu không match. */
export function parseYouTubeId(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const url = rawUrl.trim();
  if (url.length === 0) return null;

  // youtu.be/<id>
  const shortMatch = url.match(/^https?:\/\/youtu\.be\/([A-Za-z0-9_-]{6,20})/);
  if (shortMatch && shortMatch[1]) return shortMatch[1];

  // youtube.com/watch?v=<id> hoặc youtube.com/shorts/<id> hoặc /embed/<id>
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'youtube.com' && host !== 'www.youtube.com' && host !== 'm.youtube.com') {
    return null;
  }
  const v = parsed.searchParams.get('v');
  if (v && YT_ID_REGEX.test(v)) return v;
  const segs = parsed.pathname.split('/').filter(Boolean);
  // /shorts/<id>, /embed/<id>
  if (segs.length >= 2) {
    const first = segs[0];
    const second = segs[1];
    if (
      (first === 'shorts' || first === 'embed') &&
      typeof second === 'string' &&
      YT_ID_REGEX.test(second)
    ) {
      return second;
    }
  }
  return null;
}

/** Lấy Vimeo video ID từ URL. Trả về null nếu không match. */
export function parseVimeoId(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const url = rawUrl.trim();
  if (url.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  // Chấp nhận vimeo.com/<id> và player.vimeo.com/video/<id>
  if (host !== 'vimeo.com' && host !== 'www.vimeo.com' && host !== 'player.vimeo.com') {
    return null;
  }
  const segs = parsed.pathname.split('/').filter(Boolean);
  // vimeo.com/<id>
  if (segs.length >= 1 && typeof segs[0] === 'string' && VIMEO_ID_REGEX.test(segs[0])) {
    return segs[0];
  }
  // player.vimeo.com/video/<id>
  if (segs.length >= 2) {
    const first = segs[0];
    const second = segs[1];
    if (
      first === 'video' &&
      typeof second === 'string' &&
      VIMEO_ID_REGEX.test(second)
    ) {
      return second;
    }
  }
  return null;
}

export interface NormalizedVideo {
  /** URL gốc admin nhập (đã trim, đã verify đúng format provider). */
  src: string;
  /** URL dùng để nhúng vào `<iframe src>`. Server-side chuẩn hoá. */
  embedUrl: string;
  /** Thumbnail mặc định nếu admin không upload poster riêng. */
  defaultPoster: string;
}

/**
 * Chuẩn hoá URL theo provider. Trả về null nếu URL không hợp lệ với provider.
 *
 * @param provider 'youtube' | 'vimeo' | 'upload'
 * @param rawUrl URL gốc admin paste (chỉ dùng cho youtube/vimeo).
 */
export function normalizeVideoUrl(
  provider: 'youtube' | 'vimeo' | 'upload',
  rawUrl: string,
): NormalizedVideo | null {
  if (typeof rawUrl !== 'string') return null;
  const url = rawUrl.trim();
  if (url.length === 0) return null;

  if (provider === 'youtube') {
    const id = parseYouTubeId(url);
    if (!id) return null;
    return {
      src: url,
      embedUrl: `https://www.youtube.com/embed/${id}?rel=0&modestbranding=1`,
      defaultPoster: `https://img.youtube.com/vi/${id}/maxresdefault.jpg`,
    };
  }
  if (provider === 'vimeo') {
    const id = parseVimeoId(url);
    if (!id) return null;
    return {
      src: url,
      embedUrl: `https://player.vimeo.com/video/${id}`,
      defaultPoster: '', // Vimeo không cung cấp free thumbnail URL → admin phải upload.
    };
  }
  // provider === 'upload': chỉ validate là http(s) URL.
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return { src: url, embedUrl: url, defaultPoster: '' };
}

/** Provider có giá trị hợp lệ. */
export const HOME_VIDEO_PROVIDERS = ['upload', 'youtube', 'vimeo'] as const;
export type HomeVideoProvider = (typeof HOME_VIDEO_PROVIDERS)[number];

export function isHomeVideoProvider(value: unknown): value is HomeVideoProvider {
  return (
    typeof value === 'string' && (HOME_VIDEO_PROVIDERS as readonly string[]).includes(value)
  );
}