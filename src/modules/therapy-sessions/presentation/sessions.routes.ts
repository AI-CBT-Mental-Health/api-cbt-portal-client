/**
 * Therapy sessions module — lịch buổi hẹn + quy tắc lặp lại.
 *
 * Client chỉ xem lịch của chính mình. Counselor nhiều chỉnh lịch của client được
 * giao. Ghi chú lâm sàng KHÔNG bao giờ được ghi vào application log (chỉ lưu
 * trong DB + audit chỉ ghi người sửa).
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Route giờ chỉ còn validate → gọi `TherapySessionService` → trả DTO. Trước đây
 * chứa luôn `createQueryBuilder` với khoảng thời gian và `expandRecurrence`. Xem
 * `TherapySessionService.ts` cho bảng ánh xạ đầy đủ.
 *
 * ## `courseId` — vẫn phải giữ alias FE → DB
 *
 * `schedule.json` của FE dùng slug ngắn làm `courseId` (`depression-cbt`) còn
 * curriculum trong DB dùng id đầy đủ (`curriculum-depression-001`). Seed giữ
 * nguyên giá trị cũ nên mọi route vẫn dịch **một chiều** FE → DB — giữ nguyên,
 * không đụng vào.
 */
import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import {
  TherapySessionService,
  type UpdateSessionInput,
} from '../application/TherapySessionService.js';
import { NotificationService } from '../../notifications/domain/notificationService.js';
import { logger } from '../../../core/logger/logger.js';
import { TreatmentService } from '../../treatment/application/TreatmentService.js';

import { ChatService } from '../../chat/domain/chatService.js';
import { addSystemEvent } from '../../chat/domain/systemEventsStore.js';
import { randomUUID } from 'node:crypto';
import { appointmentResponseStatus } from '../application/appointmentResponse.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const SESSION_STATUSES = ['scheduled', 'proposed', 'completed', 'cancelled', 'no-show'] as const;

/** Slug của FE → id curriculum đầy đủ trong DB. */
const FE_COURSE_ID_ALIASES: Record<string, string> = {
  'depression-cbt': 'curriculum-depression-001',
  'anxiety-cbt': 'curriculum-anxiety-001',
  'ptsd-cbt': 'curriculum-panic-ptsd-001',
};

function resolveCourseId(courseId: string | null | undefined): string | null {
  if (!courseId) return null;
  return FE_COURSE_ID_ALIASES[courseId] ?? courseId;
}

const listSchema = z.object({
  clientId: z.string().max(64).optional(),
  counselorId: z.string().max(64).optional(),
  status: z.enum(SESSION_STATUSES).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  afterDate: z.iso.datetime().optional(),
  afterId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const createSchema = z.object({
  clientId: z.string().min(1).max(64),
  clientName: z.string().max(255).nullable().optional(),
  counselorId: z.string().max(64).nullable().optional(),
  courseId: z.string().min(1).max(64),
  sessionNumber: z.number().int().min(1).max(999),
  title: z.string().max(500).nullable().optional(),
  scheduledAt: z.coerce.date(),
  durationMin: z.number().int().min(5).max(480).default(50),
  type: z.string().max(32).default('video'),
  videoUrl: z.string().max(500).nullable().optional(),
  moduleIds: z.array(z.string().regex(/^provider-m(0[1-9]|1[0-8])$/)).max(18).optional(),
  notes: z.string().max(4000).nullable().optional(),
  recurringRuleId: z.string().max(64).nullable().optional(),
});

const updateSchema = z.object({
  cancellationReason: z.string().trim().min(1).max(2000).optional(),
  clientId: z.string().min(1).max(64).optional(),
  courseId: z.string().min(1).max(64).optional(),
  sessionNumber: z.number().int().min(1).max(999).nullable().optional(),
  title: z.string().max(500).nullable().optional(),
  scheduledAt: z.coerce.date().optional(),
  durationMin: z.number().int().min(5).max(480).optional(),
  status: z.enum(SESSION_STATUSES).optional(),
  type: z.string().max(32).optional(),
  videoUrl: z.string().max(500).nullable().optional(),
  moduleIds: z.array(z.string().regex(/^provider-m(0[1-9]|1[0-8])$/)).max(18).optional(),
  notes: z.string().max(4000).nullable().optional(),
  counselorId: z.string().max(64).nullable().optional(),
});

export function createTherapySessionsRouter(db: Db): Router {
  const router = Router();
  const service = new TherapySessionService(db);
  const treatmentService = new TreatmentService(db);
  const audit = new DrizzleAuditService(db);

  /** GET /api/v1/schedule/sessions. */
  router.get(
    '/sessions',
    requireAuth,
    ALL_ROLES,
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;

      // Client chỉ được xem lịch của chính mình — ghi đè `clientId` trước khi
      // lọc, kể cả khi client cố truyền `?clientId=<id người khác>`.
      const clientId = req.user!.role === 'client' ? req.user!.id : q.clientId;

      const rows = await service.list({
        clientId,
        counselorId: req.user!.role === 'therapist' ? req.user!.id : q.counselorId,
        status: q.status,
        from: q.from ? q.from.toISOString() : undefined,
        to: q.to ? q.to.toISOString() : undefined,
        limit: q.limit,
        afterDate: q.afterDate,
        afterId: q.afterId,
      });
      const last = rows.at(-1);
      res.json({
        sessions: rows,
        nextCursor:
          rows.length === q.limit && last?.scheduledAt
            ? { afterDate: last.scheduledAt, afterId: last.id }
            : null,
      });
    }),
  );

  /** GET /api/v1/schedule/recurring-rules. */
  router.get(
    '/recurring-rules',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (_req, res) => {
      const recurringRules = await service.listRecurringRules();
      res.json({ recurringRules });
    }),
  );

  /** POST /api/v1/schedule/sessions — đặt lịch mới (có thể lặp lại). */
  router.post(
    '/sessions',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;

      const base = {
        clientId: body.clientId ?? null,
        clientName: body.clientName ?? null,
        // Không truyền `counselorId` ⇒ mặc định là người đang đăng nhập.
        counselorId:
          req.user!.role === 'therapist' ? req.user!.id : (body.counselorId ?? req.user!.id),
        courseId: resolveCourseId(body.courseId),
        sessionNumber: body.sessionNumber ?? null,
        title: body.title ?? null,
        durationMin: body.durationMin,
        type: body.type,
        videoUrl: body.videoUrl ?? null,
        moduleIds: body.moduleIds,
        notes: body.notes ?? null,
      };
      // `z.coerce.date()` cho `Date` → service nhận chuỗi ISO.
      const scheduledAt = body.scheduledAt.toISOString();

      const saved = body.recurringRuleId
        ? await service.createRecurring(
            { ...base, scheduledAt, recurringRuleId: body.recurringRuleId },
            body.recurringRuleId,
          )
        : [await service.createOne({ ...base, scheduledAt })];

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'therapy_session',
        entityId: saved[0]?.id ?? '',
        metadata: { count: saved.length, recurring: Boolean(body.recurringRuleId) },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      for (const session of saved) {
        if (!session.clientId || !session.scheduledAt || !session.courseId) continue;
        try {
          await new NotificationService(db).dispatch('session_proposed', {
            userId: session.clientId,
            actorId: req.user!.id,
            actionUrl: `/client/sessions/courses/${encodeURIComponent(session.courseId)}?sessionNumber=${session.sessionNumber}&appointmentId=${encodeURIComponent(session.id)}&tab=room`,
            data: {
              sessionId: session.id,
              scheduledAt: session.scheduledAt,
              title: 'Lịch hẹn mới đang chờ bạn xác nhận',
              proposedAt: new Date(session.scheduledAt).toLocaleString('vi-VN', {
                timeZone: 'Asia/Ho_Chi_Minh',
              }),
              recipientName: 'bạn',
              counselorName: 'Tham vấn viên của bạn',
              sessionType: `Buổi điều trị ${session.sessionNumber}`,
              format: 'Trực tuyến',
              sessionNumber: session.sessionNumber,
            },
          });
        } catch (error) {
          logger.error(
            { err: error, sessionId: session.id },
            'Failed to notify client of new appointment',
          );
        }
      }
      res.status(201).json({ sessions: saved });
    }),
  );

  router.post(
    '/sessions/:id/invite',
    requireAuth,
    roleGuard('therapist'),
    asyncHandler(async (req, res) => {
      const session = await service.getById(req.params.id as string);
      if (!session) throw AppError.notFound('session');
      if (session.counselorId !== req.user!.id) throw AppError.forbidden();
      if (session.status !== 'scheduled' || !session.clientId || !session.courseId)
        throw AppError.validation({}, 'Chỉ gửi lời mời vào lịch hẹn đã được khách hàng xác nhận.');
      await service.assertEnrollment(session);
      const thread = await new ChatService(db).getOrCreateThread(session.clientId, req.user!.id);
      const linkTarget = `/therapist/clients/${encodeURIComponent(session.clientId)}/courses/${encodeURIComponent(session.courseId)}?sessionNumber=${session.sessionNumber}&appointmentId=${encodeURIComponent(session.id)}&tab=room`;
      const event = await addSystemEvent(db, {
        id: `sys-${randomUUID()}`,
        threadId: thread.id,
        kind: 'curriculum',
        title: `Mời vào phòng phiên · Buổi ${session.sessionNumber}`,
        linkTarget,
        createdAt: new Date().toISOString(),
        createdBy: req.user!.id,
      });
      await new NotificationService(db).dispatch('session_invited', {
        userId: session.clientId,
        actorId: req.user!.id,
        actionUrl: `/client/sessions/courses/${encodeURIComponent(session.courseId)}?sessionNumber=${session.sessionNumber}&appointmentId=${encodeURIComponent(session.id)}&tab=room`,
        data: { sessionId: session.id, sessionNumber: session.sessionNumber, title: event.title },
      });
      res.status(201).json({ threadId: thread.id, event });
    }),
  );

  router.post(
    '/sessions/:id/respond',
    requireAuth,
    roleGuard('client'),
    validate({
      body: z.object({
        action: z.enum(['confirm', 'decline', 'cancel']),
        reason: z.string().trim().min(1).max(2000).optional(),
      }),
    }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as { action: 'confirm' | 'decline' | 'cancel'; reason?: string };
      const existing = await service.getById(id);
      if (!existing) throw AppError.notFound('session');
      if (existing.clientId !== req.user!.id)
        throw AppError.forbidden('Bạn không thể phản hồi lịch hẹn của người khác.');
      if (body.action !== 'confirm' && !body.reason)
        throw AppError.validation({}, 'Vui lòng nhập lý do từ chối hoặc hủy lịch.');
      const status = appointmentResponseStatus(existing.status, body.action);
      const updated = await service.update(id, { status, expectedStatus: existing.status });
      await audit.record({
        actorId: req.user!.id,
        action: 'update',
        entity: 'therapy_session',
        entityId: id,
        metadata: {
          response: body.action,
          reason: body.reason,
          statusFrom: existing.status,
          statusTo: status,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      if (updated.counselorId)
        await new NotificationService(db).dispatch(
          body.action === 'confirm' ? 'session_confirmed' : 'session_cancelled',
          {
            userId: updated.counselorId,
            actorId: req.user!.id,
            actionUrl: `/therapist/clients/${encodeURIComponent(req.user!.id)}/courses/${encodeURIComponent(updated.courseId || '')}?sessionNumber=${updated.sessionNumber}&appointmentId=${encodeURIComponent(id)}`,
            data: {
              sessionId: id,
              scheduledAt: updated.scheduledAt,
              sessionNumber: updated.sessionNumber,
              title:
                body.action === 'confirm'
                  ? 'Khách hàng đã xác nhận lịch hẹn'
                  : body.action === 'decline'
                    ? 'Khách hàng đã từ chối lịch hẹn'
                    : 'Khách hàng đã hủy lịch hẹn',
              reason: body.reason,
              proposedAt: updated.scheduledAt,
              recipientName: 'bạn',
              counselorName: 'Khách hàng',
              sessionType: `Buổi ${updated.sessionNumber}`,
              format: 'Trực tuyến',
            },
          },
        );
      res.json(updated);
    }),
  );

  /** PATCH /api/v1/schedule/sessions/:id — chỉnh lịch (đổi giờ, huỷ, hoàn thành). */
  router.patch(
    '/sessions/:id',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: updateSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof updateSchema>;

      // Lấy trạng thái cũ trước khi sửa để audit log ghi được `statusFrom`.
      const existing = await service.getById(id);
      if (!existing) throw AppError.notFound('session');

      if (req.user!.role === 'therapist' && existing.counselorId !== req.user!.id)
        throw AppError.forbidden('Bạn không phụ trách phiên điều trị này.');
      if (body.counselorId !== undefined && body.counselorId !== existing.counselorId)
        throw AppError.forbidden('Không thể đổi tham vấn viên của phiên đã tạo.');
      if (existing.status === 'completed' && body.status && body.status !== 'completed')
        throw AppError.validation({}, 'Không thể đổi trạng thái phiên đã hoàn thành.');
      if (
        body.status === 'completed' &&
        (req.user!.role !== 'therapist' || existing.counselorId !== req.user!.id)
      ) {
        throw AppError.forbidden('Chỉ tham vấn viên phụ trách mới được kết thúc phiên.');
      }

      // `courseId`/`clientId`/`scheduledAt` không nằm trong `updateSchema` —
      // buổi đã gửi cho client thì khoá counselor. Khớp hành vi route cũ.
      const patch: UpdateSessionInput = {
        completedBy: body.status === 'completed' ? req.user!.id : undefined,
        clientId: body.clientId,
        courseId: body.courseId ? resolveCourseId(body.courseId)! : undefined,
        sessionNumber: body.sessionNumber,
        title: body.title,
        scheduledAt: body.scheduledAt?.toISOString(),
        durationMin: body.durationMin,
        status: body.status,
        type: body.type,
        videoUrl: body.videoUrl,
        moduleIds: body.moduleIds,
        notes: body.notes,
        counselorId: body.counselorId,
      };

      if (body.status === 'cancelled') {
        if (existing.counselorId !== req.user?.id && req.user?.role !== 'admin')
          throw AppError.forbidden('Chỉ tham vấn viên phụ trách mới được hủy lịch.');
        if (existing.status === 'completed')
          throw AppError.validation({}, 'Không thể hủy phiên đã hoàn thành.');
        if (!body.cancellationReason)
          throw AppError.validation({}, 'Vui lòng nhập lý do hủy lịch.');
      }
      if (body.status === 'scheduled' && existing.status !== 'scheduled')
        throw AppError.validation({}, 'Lịch hẹn cần được khách hàng xác nhận.');
      if (body.status === 'completed' && existing.status === 'proposed')
        throw AppError.validation(
          {},
          'Không thể hoàn thành lịch hẹn chưa được khách hàng xác nhận.',
        );
      if (body.scheduledAt !== undefined || body.durationMin !== undefined) {
        if (!['scheduled', 'proposed'].includes(existing.status))
          throw AppError.validation({}, 'Chỉ được đổi giờ lịch hẹn đang chờ hoặc đã xác nhận.');
        patch.status = 'proposed';
      }
      const updated = await service.update(id, patch);
      if (patch.status === 'proposed' && updated.clientId) {
        await new NotificationService(db).dispatch('session_proposed', {
          userId: updated.clientId,
          actorId: req.user!.id,
          actionUrl: `/client/sessions/courses/${encodeURIComponent(updated.courseId || '')}?sessionNumber=${updated.sessionNumber}&appointmentId=${encodeURIComponent(id)}&tab=room`,
          data: {
            sessionId: id,
            title: 'Lịch hẹn đã thay đổi, vui lòng xác nhận lại',
            proposedAt: updated.scheduledAt,
            scheduledAt: updated.scheduledAt,
            recipientName: 'bạn',
            counselorName: 'Tham vấn viên của bạn',
            sessionType: `Buổi ${updated.sessionNumber}`,
            format: 'Trực tuyến',
          },
        });
      }
      if (updated.status === 'cancelled' && existing.status !== 'cancelled' && updated.clientId) {
        await new NotificationService(db).dispatch('session_cancelled', {
          userId: updated.clientId,
          actorId: req.user!.id,
          actionUrl: '/client/sessions',
          data: {
            sessionId: updated.id,
            title: 'Lịch hẹn đã bị hủy',
            scheduledAt: updated.scheduledAt,
            sessionNumber: updated.sessionNumber,
            reason: body.cancellationReason,
          },
        });
      }

      // Phase E — buổi vừa hoàn thành → tính lại % tiến độ của enrollment.
      // Chỉ chạy khi status vừa chuyển sang 'completed' và buổi gắn với
      // curriculum + client (cần cả 2 để suy ra enrollment tương ứng).
      if (
        updated.status === 'completed' &&
        existing.status !== 'completed' &&
        updated.clientId &&
        updated.courseId
      ) {
        await treatmentService.recomputeEnrollmentProgress({
          clientId: updated.clientId,
          curriculumId: updated.courseId,
        });
      }

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'therapy_session',
        entityId: id,
        metadata: {
          // `Object.keys(body)` của route cũ đếm cả key không có giá trị
          // (`undefined`). Dùng danh sách field thực sự đổi cho chính xác.
          fields: Object.keys(patch).filter(
            (k) => patch[k as keyof UpdateSessionInput] !== undefined,
          ),
          statusFrom: existing.status,
          statusTo: updated.status,
          ...(body.status === 'cancelled' ? { cancellationReason: body.cancellationReason } : {}),
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json(updated);
    }),
  );

  /** DELETE /api/v1/schedule/sessions/:id — huỷ lịch (soft delete). */
  router.delete('/sessions/:id', requireAuth, COUNSELOR_UP, (_req, _res, next) => {
    next(
      AppError.validation(
        {},
        'Không được xóa lịch hẹn. Vui lòng dùng thao tác hủy lịch với lý do để thông báo cho khách hàng.',
      ),
    );
  });

  return router;
}
