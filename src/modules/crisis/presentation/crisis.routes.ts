/**
 * Crisis module — hotline lookup, safety plan CRUD, crisis detection.
 *
 * Bien lanh su:
 * - `GET  /crisis/hotlines` public, dung de hien thi duong day khan cap.
 * - `POST /crisis/detect` quet text, tra ve escalation plan + hotline.
 * - Safety plan chi doc/ghi qua `requireAuth`; benh nhan tu viet duoc
 *   (Safety Plan la cong cu *ban tu viet*, khong phai bac si ghi hộ).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { AppError } from '../../../core/errors/AppError.js';
import { logger } from '../../../core/logger/logger.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { Alert, CrisisResource, SafetyPlanEntity, User } from '../../../database/entities/index.js';
import { CRISIS_RESPONSE_NOTE, type Role } from '../../../config/constants.js';
import { detectCrisis } from '../domain/crisisDetector.js';
import {
  calculateSafetyPlanCompletion,
  validateSafetyPlan,
  type Hotline,
  type SafetyPlan,
} from '../../safety-plan/domain/safetyPlan.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');

const detectSchema = z.object({
  text: z.string().min(1).max(10_000),
  location: z.string().max(255).optional(),
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
});

const savePlanSchema = z.object({
  clientId: z.string().min(1).max(64),
  warningSigns: z.array(z.string().max(500)).default([]),
  internalCoping: z.array(z.string().max(500)).default([]),
  socialDistractions: z.array(z.string().max(500)).default([]),
  supportContacts: z.array(z.string().max(500)).default([]),
  professionalContacts: z.array(z.string().max(500)).default([]),
  lethalMeans: z.array(z.string().max(500)).default([]),
  reasonsToLive: z.array(z.string().max(500)).default([]),
  location: z.string().max(500).default(''),
  emergencyContact: z.string().max(100).default(''),
});

const updatePlanSchema = savePlanSchema.partial().omit({ clientId: true });

/**
 * Bỏ dấu tiếng Việt để so khớp region không phụ thuộc dấu.
 * Dữ liệu trong DB lưu có dấu ("Toàn quốc", "Hà Nội") nhưng client có thể
 * gửi "Hà Nội" hoặc "Ha Noi" — cả hai đều phải ra kết quả như nhau.
 */
function stripDiacritics(value: string): string {
  return value
    .normalize('NFD')
    // \u0300-\u036f là dải dấu kết hợp (combining marks) sinh ra sau NFD.
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/** Region "toàn quốc" luôn được trả về vì dùng được ở mọi địa phương. */
const NATIONWIDE_REGION = 'toàn quốc';

/**
 * Hotline khớp `region` yêu cầu, hoặc là hotline toàn quốc.
 *
 * Luôn bao gồm hotline toàn quốc: số cứu hộ (111, 115, 1900 1533) phải hiện
 * với mọi truy vấn lọc theo vùng — đây là đường dẫn an toàn bệnh nhân, không
 * được phép phụ thuộc vào việc client gõ đúng dấu.
 */
function matchesRegion(hotlineRegion: string | undefined, requested: string): boolean {
  const wanted = stripDiacritics(requested);
  const actual = hotlineRegion ? stripDiacritics(hotlineRegion) : '';
  return actual === wanted || actual === stripDiacritics(NATIONWIDE_REGION);
}

function toHotline(row: CrisisResource): Hotline {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    type: row.type,
    region: row.region ?? undefined,
    available24h: (row.availability ?? '').includes('24'),
    languages: row.languages ?? undefined,
  };
}

/**
 * Doi entity (nullable, co createdAt: Date) sang shape domain
 * (bat bien, string khong null) ma `validateSafetyPlan` mong doi.
 */
function toDomainPlan(row: {
  warningSigns: string[] | null;
  internalCoping: string[] | null;
  socialDistractions: string[] | null;
  supportContacts: string[] | null;
  professionalContacts: string[] | null;
  lethalMeans: string[] | null;
  reasonsToLive: string[] | null;
  location: string | null;
  emergencyContact: string | null;
}): SafetyPlan {
  return {
    warningSigns: row.warningSigns ?? [],
    internalCoping: row.internalCoping ?? [],
    socialDistractions: row.socialDistractions ?? [],
    supportContacts: row.supportContacts ?? [],
    professionalContacts: row.professionalContacts ?? [],
    lethalMeans: row.lethalMeans ?? [],
    reasonsToLive: row.reasonsToLive ?? [],
    location: row.location ?? '',
    emergencyContact: row.emergencyContact ?? '',
  };
}

export function createCrisisRouter(dataSource: DataSource): Router {
  const router = Router();
  const crisisRepo = dataSource.getRepository(CrisisResource);
  const alertRepo = dataSource.getRepository(Alert);
  const planRepo = dataSource.getRepository(SafetyPlanEntity);
  const userRepo = dataSource.getRepository(User);
  const audit = new AuditService(dataSource);

  /** GET /api/v1/crisis/hotlines — public. */
  router.get(
    '/hotlines',
    asyncHandler(async (req, res) => {
      const type = typeof req.query.type === 'string' ? req.query.type : undefined;
      const region = typeof req.query.region === 'string' ? req.query.region : undefined;
      const all = await crisisRepo.find();
      const hotlines = all
        .map(toHotline)
        .filter((h) => (type ? h.type === type : true))
        .filter((h) => (region ? matchesRegion(h.region, region) : true));
      res.json({ hotlines, note: CRISIS_RESPONSE_NOTE });
    }),
  );

  /** GET /api/v1/crisis/note — canh bao "Brief CBT khong phu hop khu ng hoang". */
  router.get('/note', (_req, res) => {
    res.json({ note: CRISIS_RESPONSE_NOTE });
  });

  /**
   * POST /api/v1/crisis/detect — quet noi dung bat ky (chat, intake, ghi chu).
   * Severity `high`/`medium` se tao Alert de counselor/supervisor xu ly ngay.
   */
  router.post(
    '/detect',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: detectSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof detectSchema>;

      const hotlines = (await crisisRepo.find()).map(toHotline);
      const result = detectCrisis(body.text, {
        hotlines,
        location: body.location,
        phq9Score: body.phq9Score,
      });

      if (result.severity === 'high' || result.severity === 'medium') {
        // Audit chi luu muc do, KHONG luu nguyen van ban benh nhan nhap.
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'crisis-detected',
          entity: 'crisis_detection',
          entityId: body.text.slice(0, 32),
          metadata: {
            severity: result.severity,
            hardBlock: result.hardBlock,
            termCount: result.flaggedTerms.length,
          },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        logger.warn(
          { severity: result.severity, actorId: req.user?.id },
          'Crisis detected trong noi dung nguoi dung',
        );

        // Tao Alert de co nguoi chiu trach nhiem xu ly. Khong tao thi phat hien
        // khung hoang chi ton tai o log — khong ai nhin thay, va man hinh
        // giám sát / triage (`GET /alerts`) luon rong.
        //
        // Client thi gan cho chinh minh; nhan vien y te ghi chu ve benh nhan
        // khac nen khong gan `clientId` (khong ro danh tinh ai) — supervisor
        // se gan nguoi xu ly khi triage.
        const role = req.user?.role;
        const isClient = role === 'client';
        const alert = await alertRepo.save(
          alertRepo.create({
            id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            clientId: isClient ? (req.user?.id ?? null) : null,
            counselorId: null,
            severity: result.severity,
            type: result.hardBlock ? 'crisis' : 'chat_risk',
            title: isClient
              ? 'Canh bao khung hoang tu noi dung benh nhan'
              : 'Canh bao khung hoang phat hien trong ghi chu nhan vien',
            // Chi luu so luong tu khoa bi flag, khong luu nguyen van ban.
            description:
              `Phat hien ${result.flaggedTerms.length} tu khoa rui ro` +
              (result.hardBlock ? ', chan noi dung ngay' : '') +
              '.',
            triggeredAt: new Date(),
            status: 'pending',
          }),
        );

        result.alertId = alert.id;
      }

      res.json(result);
    }),
  );

  /** GET /api/v1/crisis/safety-plan/:clientId — plan active cua client. */
  router.get(
    '/safety-plan/:clientId',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const clientId = req.params.clientId as string;
      const plan = await planRepo.findOne({ where: { clientId, isActive: true } });
      if (!plan) {
        res.json({ plan: null, validation: validateSafetyPlan(null) });
        return;
      }
      res.json({
        plan,
        validation: validateSafetyPlan(toDomainPlan(plan)),
      });
    }),
  );

  /** POST /api/v1/crisis/safety-plan — tao plan moi (benh nhan tu viet). */
  router.post(
    '/safety-plan',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: savePlanSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof savePlanSchema>;

      const clientId = resolveClientId(req.user?.role, body.clientId, req.user?.id);
      if (!(await userRepo.exists({ where: { id: clientId } }))) {
        throw AppError.notFound('client');
      }

      // Chi mot plan active tai mot thoi diem.
      await planRepo.update({ clientId, isActive: true }, { isActive: false });

      const validation = validateSafetyPlan(body);
      const completion = calculateSafetyPlanCompletion(body);

      const saved = await planRepo.save(
        planRepo.create({
          id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId,
          warningSigns: body.warningSigns,
          internalCoping: body.internalCoping,
          socialDistractions: body.socialDistractions,
          supportContacts: body.supportContacts,
          professionalContacts: body.professionalContacts,
          lethalMeans: body.lethalMeans,
          reasonsToLive: body.reasonsToLive,
          location: body.location,
          emergencyContact: body.emergencyContact,
          completionPercent: completion,
          isActive: true,
          createdById: req.user?.id ?? null,
        }),
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'safety_plan',
        entityId: saved.id,
        metadata: { completionPercent: completion, valid: validation.valid },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json({ plan: saved, validation, completionPercent: completion });
    }),
  );

  /** PUT /api/v1/crisis/safety-plan/:id — chinh sua plan da co. */
  router.put(
    '/safety-plan/:id',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: updatePlanSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof updatePlanSchema>;

      const existing = await planRepo.findOneBy({ id });
      if (!existing) throw AppError.notFound('safety plan');

      const merged = toDomainPlan({ ...existing, ...body });
      const validation = validateSafetyPlan(merged);
      const completion = calculateSafetyPlanCompletion(merged);

      await planRepo.update(
        { id },
        { ...body, completionPercent: completion },
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'safety_plan',
        entityId: id,
        metadata: { completionPercent: completion, valid: validation.valid },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await planRepo.findOneBy({ id });
      res.json({ plan: updated, validation, completionPercent: completion });
    }),
  );

  return router;
}

/**
 * Client chi duoc viet safety plan cua chinh minh — khong viet ho nguoi khac.
 * Nhan vien y te duoc chi dinh clientId.
 */
function resolveClientId(
  role: Role | undefined,
  requested: string,
  selfId: string | undefined,
): string {
  if (role === 'client') {
    return selfId ?? requested;
  }
  return requested;
}
