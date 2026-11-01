/**
 * Seed bảng vận hành (operations domain):
 * - audit_logs (được tạo tự động bởi hệ thống → không seed)
 * - rate_limit_settings (seed 4 entry cho 4 limiters)
 * - data_retention_policies (seed chính sách giữ dữ liệu)
 * - deletionRequests (không seed thường niên)
 * - crisisResources (seed từ fixtures, hoặc dữ liệu hỏa tốc)
 *
 * Lệnh: gọi từ run-seeds.ts → không chạy độc lập.
 */
import { inArray } from 'drizzle-orm';
import { logger } from '../../core/logger/logger.js';
import { type Db, getDbSync } from '../db.js';
import { rateLimitSettings, crisisResources } from '../drizzle/schema.js';
import { RATE_LIMIT_KEYS } from '../rateLimitKeys.js';
import { encodeJson } from './json.js';

export async function seedOperational(
  db: Db = getDbSync(),
): Promise<{ rateLimitSettingsCreated: number; crisisResourcesCreated: number }> {
  const now = new Date().toISOString();
  let rateLimitSettingsCreated = 0;
  let crisisResourcesCreated = 0;

  // ─── 1. Rate Limit Settings (4 limiters: general, auth, clinical, chat) ───
  for (const key of RATE_LIMIT_KEYS) {
    const existing = (
      await db
        .select({ id: rateLimitSettings.id })
        .from(rateLimitSettings)
        .where(inArray(rateLimitSettings.settingKey, [key]))
    )[0];
    if (!existing) {
      await db.insert(rateLimitSettings).values({
        id: `rls-${key}`,
        settingKey: key,
        isEnabled: false, // opt-in: admin tự bật
        reason: null,
        changedBy: null,
        expiresAt: null,
        createdAt: now,
        updatedAt: now,
      });
      rateLimitSettingsCreated++;
    }
  }

  // ─── 2. Crisis Resources (hotline & support services) ──────────────────────
  const crisisData = [
    {
      id: 'cr-001',
      name: '24/7 - Đường dây nóng tâm lý Tự tử',
      phone: '1800-5899',
      availability: 'Mở cửa 24/7',
      languages: encodeJson(['Tiếng Việt']),
      region: 'Toàn quốc',
      type: 'crisis' as const,
      description: 'Hỗ trợ tâm lý ngay lập tức cho những người có suy nghĩ tự tử.',
    },
    {
      id: 'cr-002',
      name: 'Bệnh viện Tâm thần Trung ương',
      phone: '(024) 3726 5121',
      availability: 'Mở cửa 24/7',
      languages: encodeJson(['Tiếng Việt']),
      region: 'Hà Nội',
      type: 'facility' as const,
      description: 'Cơ sở chuyên khám chữa bệnh tâm thần hàng đầu.',
    },
    {
      id: 'cr-003',
      name: 'Trung tâm Tư vấn & Hỗ trợ Tâm lý MIND',
      phone: '(028) 3827 1501',
      availability: '8:00 - 20:00 (Thứ 2 - Chủ nhật)',
      languages: encodeJson(['Tiếng Việt', 'Tiếng Anh']),
      region: 'TP. Hồ Chí Minh',
      type: 'psychological' as const,
      description: 'Dịch vụ tư vấn tâm lý cá nhân, nhóm & gia đình.',
    },
    {
      id: 'cr-004',
      name: 'Tổ chức Y tế Thế giới (WHO) - Hỗ trợ Y tế Toàn cầu',
      phone: '+1-800-999-1937',
      availability: '24/7 (Online)',
      languages: encodeJson(['Tiếng Anh', 'Tiếng Việt']),
      region: 'Quốc tế',
      type: 'text' as const,
      description: 'Dịch vụ hỗ trợ sức khỏe tâm thần toàn cầu.',
    },
    {
      id: 'cr-005',
      name: 'Hotline Tự tử Quốc tế (International Suicide Hotline)',
      phone: '+1-800-273-8255',
      availability: '24/7',
      languages: encodeJson(['Tiếng Anh']),
      region: 'Quốc tế',
      type: 'text' as const,
      description: 'Hỗ trợ tiếng Anh 24/7 cho những ai có suy nghĩ tự tử.',
    },
  ];

  const existingCrisisIds = new Set(
    (
      await db
        .selectDistinct({ id: crisisResources.id })
        .from(crisisResources)
        .where(
          inArray(
            crisisResources.id,
            crisisData.map((c) => c.id),
          ),
        )
    ).map((r) => r.id),
  );

  const missingCrisis = crisisData.filter((c) => !existingCrisisIds.has(c.id));
  if (missingCrisis.length > 0) {
    for (const cr of missingCrisis) {
      await db.insert(crisisResources).values({
        ...cr,
        createdAt: now,
        updatedAt: now,
      });
    }
    crisisResourcesCreated = missingCrisis.length;
  }

  logger.info({ rateLimitSettingsCreated, crisisResourcesCreated }, 'Operational tables seeded');
  return { rateLimitSettingsCreated, crisisResourcesCreated };
}
