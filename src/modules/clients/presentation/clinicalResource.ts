import { type Router } from 'express';
import type { DataSource, EntityTarget, ObjectLiteral, Repository } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { roleGuard, requireAuth } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { User } from '../../../database/entities/index.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const STAFF_ONLY = roleGuard('therapist', 'supervisor', 'admin');

export interface ClinicalResourceOptions<T extends ObjectLiteral> {
  path: string;
  entity: EntityTarget<T>;
  auditEntity: string;
  /**
   * Chuan hoa body -> patch cua entity. Co tra ve `Record<string, unknown>`
   * vi du lieu sanh ra tu request luon la input khong tin cayy; rang buoc
   * kieu duoc TypeORM ap lai o `repo.create()/save()`.
   */
  sanitize: (body: Record<string, unknown>) => Record<string, unknown>;
  /** Client duoc tao ban ghi hay chi chuyen vien. Mac dinh true. */
  allowClientWrite?: boolean;
}

/**
 * Ghep CRUD cho mot bang lam sang vao router cha.
 * Data-driven de tranh lap ~12 route giong het nhau.
 */
export function registerClinicalResource<T extends ObjectLiteral>(
  dataSource: DataSource,
  parent: Router,
  options: ClinicalResourceOptions<T>,
): void {
  const audit = new AuditService(dataSource);
  const userRepo = dataSource.getRepository(User);
  const repo = dataSource.getRepository<T>(options.entity) as Repository<
    T & { clientId: string; id: string }
  >;
  const writeGuards =
    options.allowClientWrite === false
      ? [requireAuth, STAFF_ONLY]
      : [requireAuth, ALL_ROLES];

  parent.get(
    `/:id/${options.path}`,
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const rows = await repo.find({
        where: { clientId: req.params.id as string },
        order: { createdAt: 'DESC' },
      } as never);
      res.json({ [options.path]: rows });
    }),
  );

  parent.post(
    `/:id/${options.path}`,
    ...writeGuards,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      if (!(await userRepo.exists({ where: { id: clientId } }))) {
        throw AppError.notFound('client');
      }
      const patch = options.sanitize(req.body as Record<string, unknown>);

      const row = repo.create({
        ...patch,
        id: `${options.path.slice(0, 3)}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId,
      } as never);

      const saved = (await repo.save(row as never)) as unknown as { id: string };
      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: options.auditEntity,
        entityId: saved.id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.status(201).json(saved);
    }),
  );

  parent.patch(
    `/:id/${options.path}/:recordId`,
    ...writeGuards,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const patch = options.sanitize(req.body as Record<string, unknown>);
      if (Object.keys(patch).length === 0) {
        throw AppError.validation({}, 'Khong co truong nao de cap nhat');
      }
      await repo.update({ id: req.params.recordId as string } as never, patch as never);
      const updated = await repo.findOneBy({ id: req.params.recordId as string } as never);
      if (!updated) throw AppError.notFound(options.path);
      res.json(updated);
    }),
  );
}
