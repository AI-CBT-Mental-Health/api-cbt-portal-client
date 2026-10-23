/**
 * Gộp CRUD cho một bảng lâm sàng vào router cha — data-driven.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Ba điểm khác biệt so với bản TypeORM:
 *
 * | Điều TypeORM làm | Cách làm ở đây |
 * | --- | --- |
 * | `getRepository(entity)` với entity class | truyền **table object** của schema Drizzle |
 * | `@DeleteDateColumn` tự lọc row đã xoá | `isNull(deletedAt)` tường minh ở mọi query đọc |
 * | `repo.create({...})` + `save()` | `db.insert(table).values({...})` |
 * | `repo.update({ id }, patch)` | `db.update(table).set(patch).where(eq(id))` |
 *
 * ## Vì sao `entity` đổi thành `table`
 *
 * TypeORM nhận entity class để biết metadata (cột, quan hệ, soft-delete).
 * Drizzle không cần metadata — mọi thứ đã nằm trong table object của schema.
 * Truyền table object cũng an toàn hơn: không thể truyền nhầm entity của
 * module khác.
 */
import { type Router } from 'express';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { type MsSqlTable } from 'drizzle-orm/mssql-core';

import { asyncHandler } from '../../../core/http/validate.js';
import { roleGuard, requireAuth } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { AppError } from '../../../core/errors/AppError.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { type Db } from '../../../database/db.js';
import { users } from '../../../database/drizzle/schema.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const STAFF_ONLY = roleGuard('therapist', 'supervisor', 'admin');

/**
 * Table lâm sàng dùng chung — đều có cùng cấu trúc: `id`, `clientId`,
 * `createdAt`, `updatedAt`, `deletedAt`.
 */
export interface ClinicalTable extends MsSqlTable {
  id: unknown;
  clientId: unknown;
  createdAt: unknown;
  updatedAt: unknown;
  deletedAt: unknown;
}

export interface ClinicalResourceOptions {
  path: string;
  /** Table object của schema Drizzle. */
  table: ClinicalTable;
  auditEntity: string;
  /**
   * Chuẩn hoá body → patch của row. Trả về `Record<string, unknown>` vì dữ
   * liệu sinh ra từ request luôn là input không tin cậy; ràng buộc kiểu được
   * TypeScript á lại ở `insert()`/`update()`.
   */
  sanitize: (body: Record<string, unknown>) => Record<string, unknown>;
  /** Client được tạo bản ghi hay chỉ chuyên viên. Mặc định true. */
  allowClientWrite?: boolean;
}

/**
 * Gộp CRUD cho một bảng lâm sàng vào router cha.
 * Data-driven để tránh lặp ~12 route giống hệt nhau.
 */
export function registerClinicalResource(
  db: Db,
  parent: Router,
  options: ClinicalResourceOptions,
): void {
  const audit = new DrizzleAuditService(db);
  const table = options.table;
  const writeGuards =
    options.allowClientWrite === false
      ? [requireAuth, STAFF_ONLY]
      : [requireAuth, ALL_ROLES];

  /**
   * Cột `clientId` — dùng để lọc và ghi.
   *
   * Ép kiểu ở đây một lần thay vì rải `as never` khắp nơi: kiểu cột thực tế
   * là `MsSqlColumn<string>` nhưng `ClinicalTable` khai báo `unknown` để các
   * bảng có cột khác nhau vẫn dùng chung được interface.
   */
  const clientIdCol = table.clientId as Parameters<typeof eq>[0] & {
    name: string;
  };
  const idCol = table.id as Parameters<typeof eq>[0] & { name: string };
  const deletedAtCol = table.deletedAt as Parameters<typeof isNull>[0];
  const createdAtCol = table.createdAt as Parameters<typeof desc>[0];

  parent.get(
    `/:id/${options.path}`,
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const rows = await db
        .select()
        .from(table)
        .where(
          and(
            eq(clientIdCol, req.params.id as string),
            isNull(deletedAtCol),
          ),
        )
        .orderBy(desc(createdAtCol));
      res.json({ [options.path]: rows });
    }),
  );

  parent.post(
    `/:id/${options.path}`,
    ...writeGuards,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const clientId = req.params.id as string;
      const exists = await db
        .select({ id: users.id })
        .top(1)
        .from(users)
        .where(and(eq(users.id, clientId), isNull(users.deletedAt)));
      if (exists.length === 0) {
        throw AppError.notFound('client');
      }

      const patch = options.sanitize(req.body as Record<string, unknown>);
      const now = new Date().toISOString();
      const id = `${options.path.slice(0, 3)}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      await db.insert(table).values({
        ...patch,
        id,
        clientId,
        createdAt: now,
        updatedAt: now,
      } as never);

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: options.auditEntity,
        entityId: id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const rows = await db
        .select()
        .top(1)
        .from(table)
        .where(eq(idCol, id));
      res.status(201).json(rows[0] ?? { id });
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

      const recordId = req.params.recordId as string;
      await db
        .update(table)
        .set({ ...patch, updatedAt: new Date().toISOString() })
        .where(eq(idCol, recordId));

      const updated = await db
        .select()
        .top(1)
        .from(table)
        .where(eq(idCol, recordId));
      if (updated.length === 0) throw AppError.notFound(options.path);
      res.json(updated[0]);
    }),
  );
}
