/**
 * @file Force-fix partners data (one-shot migration patch).
 *
 * Ngày tạo: 2026-10-11 — vá bug seed cũ trong `run-seeds.ts` đã gán
 * `fullName` vào cột `logo` (label tiếng Việt, không phải URL) khiến
 * SmartImage render 404.
 *
 * Hành vi:
 *  - Đọc lại `cbt-portal-client/public/_legacy/data/partners.json`.
 *  - UPDATE row với id tương ứng: name giữ, logo=NULL, url=URL parse được.
 *  - KHÔNG xoá data khác.
 *
 * Cách dùng: `npm run db:fix-partners` (đã thêm script ở package.json).
 * Sau khi chạy có thể xoá file này nếu muốn — chỉ là vá tạm, seed chính
 * (`run-seeds.ts`) đã được sửa để chạy đúng cho lần `db:reset` kế tiếp.
 */
import 'dotenv/config';
import 'reflect-metadata';

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AppDataSource } from '../data-source.js';
import { logger } from '../../core/logger/logger.js';
import { Partner } from '../entities/Partner.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FE_PARTNERS_PRIMARY = resolve(
  HERE,
  '../../../../cbt-portal-client/public/_legacy/data/partners.json',
);
const FE_PARTNERS_FALLBACK = resolve(
  HERE,
  '../../../../cbt-portal-client/public/data/partners.json',
);

const ALLOWED_TYPES = new Set([
  'government',
  'international',
  'academic',
  'association',
]);

async function main() {
  const dataSource = await AppDataSource.initialize();
  const partnerRepo = dataSource.getRepository(Partner);

  const jsonPath = existsSync(FE_PARTNERS_PRIMARY)
    ? FE_PARTNERS_PRIMARY
    : FE_PARTNERS_FALLBACK;
  if (!existsSync(jsonPath)) {
    logger.error({ path: jsonPath }, 'Không tìm thấy partners.json');
    process.exit(1);
  }

  const json = JSON.parse(readFileSync(jsonPath, 'utf8')) as {
    partners: Array<
      Record<string, unknown> & {
        id: string;
        name: string;
        url?: string;
        type?: string;
      }
    >;
  };

  let updated = 0;
  for (const p of json.partners) {
    let website: string | null = null;
    if (typeof p.url === 'string' && p.url.trim()) {
      try {
        const u = new URL(p.url);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          website = u.toString();
        }
      } catch {
        website = null;
      }
    }
    const partnerType =
      typeof p.type === 'string' && ALLOWED_TYPES.has(p.type) ? p.type : 'association';
    const result = await partnerRepo.update(
      { id: p.id },
      {
        name: String(p.name),
        logo: null,
        url: website,
        type: partnerType as 'association' | 'government' | 'international' | 'academic',
      },
    );
    if (result.affected) updated += result.affected;
  }

  logger.info({ updated, total: json.partners.length }, '✅ Đã vá logo/url/type cho partners');
  await dataSource.destroy();
}

main().catch((err) => {
  logger.error({ err }, 'Vá partners thất bại');
  process.exit(1);
});
