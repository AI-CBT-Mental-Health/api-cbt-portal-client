/**
 * CORS origin resolution — nguon suy luat duy nhat cho ca HTTP va WebSocket.
 *
 * ## Vay sao can module rieng
 *
 * `http://localhost:5173` va `http://127.0.0.1:5173` la HAI origin khac
 * nhau theo RFC 6454 (khac nhau o host, giong port). Browser gui dung
 * `Origin` header tu host nao nguoi dung go, nen whitelist chi mot trong hai
 * se lam FE bi chan CORS "ngau nhien" tuy theo cach trinh duyet resolve
 * host. Voi dev server Vite, ca hai dang deu phai duoc allow.
 *
 * ## Ranh gioi production
 *
 * Production KHONG duoc tu dong them origin dev. Chi dung dung danh sach
 * `CORS_ORIGINS` do nguoi trien khai cau hinh (domain that / reverse proxy).
 * Bat ky origin loopback nao xuat hien o production deu la cau hinh sai.
 *
 * ## Dung chung
 *
 * Express (`cors` middleware) va Socket.IO deu lay danh sach tu day, nen
 * HTTP va socket luon khop. Truong hop lệch — HTTP cho phep nhung socket
 * chan — se lam chat vo khong giai thich duoc vi "API van chay".
 */

/**
 * Origin cua Vite dev server o moi truong khong phai production.
 *
 * Giu ca hai dang host de khong phu thuoc cach trinh duyet resolve
 * `localhost` (mot so browser uu tien IPv4 literal `127.0.0.1`).
 */
export const DEV_LOOPBACK_ORIGINS: readonly string[] = Object.freeze([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

/** Context dung de quyet dinh co them origin dev hay khong. */
export interface CorsResolutionContext {
  /** `true` khi `NODE_ENV=production` — khi do KHONG them origin dev. */
  isProduction: boolean;
}

/**
 * Chuoi `CORS_ORIGINS` raw -> danh sach origin da chuan hoa.
 *
 * - Tach theo dau phay, cat khoang trang thua.
 * - Loai bo phan tu rong.
 * - Giu nguyen thu tu xuat hien de log de doc.
 */
function splitOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Giai quyet danh sach origin cuoi cung cho CORS.
 *
 * - Non-production: giu origin da cau hinh + them `DEV_LOOPBACK_ORIGINS`.
 * - Production: chi giu origin da cau hinh.
 * - Loai bo trung lap (nhung giu thu tu dau xuat hien).
 */
export function resolveCorsOrigins(
  raw: string,
  { isProduction }: CorsResolutionContext,
): string[] {
  const configured = splitOrigins(raw);
  const candidates = isProduction ? configured : [...configured, ...DEV_LOOPBACK_ORIGINS];

  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const origin of candidates) {
    if (seen.has(origin)) continue;
    seen.add(origin);
    resolved.push(origin);
  }
  return resolved;
}

/**
 * Kiem tra mot `Origin` header co duoc phep goi API hay khong.
 *
 * - Khong co `Origin` (curl, server-to-server) -> phep.
 * - Wildcard `*` trong danh sach -> phep moi origin.
 * - Nguoi else khop chinh xac voi mot phan tu trong danh sach.
 */
export function isOriginAllowed(origins: readonly string[], origin: string | undefined): boolean {
  if (!origin) return true;
  if (origins.includes('*')) return true;
  return origins.includes(origin);
}
