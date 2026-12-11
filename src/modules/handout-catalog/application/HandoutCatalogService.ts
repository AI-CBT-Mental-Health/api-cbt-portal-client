/**
 * HandoutCatalogService — CRUD catalog schema cho counselor.
 *
 * Theo yeu cau "bai tap phai do bac si tao, khong duoc hardcode", moi
 * counselor tu tao/sua/xoa schema (form worksheet) cho caseload cua minh.
 * Admin/seed tao `global` template, moi counselor deu thay va copy.
 *
 * Phan biet voi `Exercise` (bai tap ca nhan gan cho 1 client): Exercise la
 * assignment, HandoutDefinition la schema catalog nhieu lan dung.
 *
 * ## Pha 2 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Ba hành vi của TypeORM phải viết tay:
 *
 * | Hành vi TypeORM | TypeORM tự lo | Cách làm ở đây |
 * | --- | --- | --- |
 * | Soft delete (`@DeleteDateColumn`) | tự thêm `deleted_at IS NULL` vào **mọi** query | `findById()` viết tường minh; `softDeleteForCounselor()` UPDATE `deleted_at` thay vì xoá |
 * | `fields` kiểu `simple-json` | tự `JSON.stringify` / `parse` cột `ntext` | `toRecord()` parse khi đọc, `JSON.stringify` khi ghi |
 * | `.save()` partial | chỉ set field được patch | `updateForCounselor()` lọc `patch.<field> !== undefined` |
 *
 * Timestamp: `AppBaseEntity` dùng `@CreateDateColumn`/`@UpdateDateColumn`
 * (driver tự ghi), Drizzle thì ta ghi tường minh `toISOString()` — cột khai
 * báo `datetime2({ mode: 'string' })` nên giá trị là chuỗi ISO.
 */
import { and, asc, eq, isNull, or } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import { handoutDefinitions } from '../../../database/drizzle/schema.js';
import type { Role } from '../../../config/constants.js';
import {
  parseWorksheetLayout,
  type WorksheetCellStyle,
  type WorksheetLayout,
} from '../../exercises/domain/worksheetLayout.js';
import { parseHandoutFields, serializeHandoutFields } from '../domain/handoutFields.js';

/**
 * Row `handout_definitions` đã parse sẵn cho nghiệp vụ.
 *
 * ## Vì sao không trả row thô của Drizzle
 *
 * Khác biệt so với bản TypeORM cũ, do Drizzle không có codec JSON cho MSSQL:
 *
 * | Kiểu | `fields` | `createdAt` / `updatedAt` |
 * | ---- | -------- | ------------------------- |
 * | Entity TypeORM (`simple-json`, `@CreateDateColumn`) | `unknown[] \| null` | `Date` |
 * | Row thô Drizzle (cột là `ntext`) | `string \| null` (chuỗi JSON) | `string` (chuỗi ISO) |
 * | `HandoutRecord` (bên dưới) | `unknown[] \| null` đã parse | `string` |
 *
 * Ta parse `fields` **tại biên service** để tầng trên (route, DTO) không phải
 * tự `JSON.parse` ở mọi chỗ — giống hệt trải nghiệm của TypeORM.
 *
 * Timestamp giữ dạng **chuỗi ISO** (không đổi sang `Date`) vì cột là
 * `datetime2(..., { mode: 'string' })`. Client nhận JSON nên chuỗi ISO là
 * dạng tự nhiên, và tránh mất độ chính xác khi `JSON.stringify(Date)`.
 */
export interface HandoutRecord {
  id: string;
  title: string;
  category: string;
  duration: string | null;
  source: string | null;
  description: string | null;
  /** Đã parse từ JSON string trong cột `ntext`. `null` khi cột NULL. */
  fields: unknown[] | null;
  /**
   * Layout bảng đã parse từ envelope `{ fields, layout }` trong cùng cột.
   * `null` với dữ liệu cũ (mảng thuần) hoặc khi handout không có bảng.
   */
  layout: WorksheetLayout | null;
  /** Printable attachment uploaded by admin (PDF/Word/Excel). */
  fileUrl: string | null;
  fileName: string | null;
  fileSize: number | null;
  fileMime: string | null;
  scope: 'global' | 'personal';
  createdById: string | null;
  version: number;
  /** Chuỗi ISO — xem giải thích ở trên. */
  createdAt: string;
  updatedAt: string;
}

/**
 * Schema 1 field trong handout form. Validate shape truoc khi ghi DB.
 * Luon dung type literal (khong dung `any`) de tranh schema qua loose.
 */
export interface HandoutFieldSchema {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'radio' | 'checkbox' | 'multiselect';
  required?: boolean;
  options?: string[];
  placeholder?: string;
  min?: number;
  max?: number;
  /** Định dạng ô của field — xem `worksheetCellStyleSchema`. */
  style?: WorksheetCellStyle;
}

/**
 * Giới hạn input field[] — cùng giới hạn với `worksheetFieldSchema` dùng khi
 * giao bài, để catalog không nhận dữ liệu mà snapshot giao bài sẽ cắt bỏ.
 */
export const MAX_HANDOUT_FIELDS = 200;
/** Số option tối đa của một field select/radio/multiselect. */
export const MAX_FIELD_OPTIONS = 200;
/** Độ dài tối đa của một option. */
export const MAX_FIELD_OPTION_LENGTH = 500;

/**
 * Payload tao/sua handout catalog (input FE gui len).
 */
export interface HandoutCatalogInput {
  title: string;
  category?: string;
  duration?: string | null;
  source?: string | null;
  description?: string | null;
  fields?: HandoutFieldSchema[];
  /** Bố cục bảng của các field; id trong layout phải thuộc `fields`. */
  layout?: WorksheetLayout | null;
}

export class HandoutCatalogService {
  constructor(private readonly db: Db) {}

  /**
   * Tìm 1 handout theo id, **loại trừ** row đã soft-delete.
   *
   * TypeORM `@DeleteDateColumn` tự thêm `deleted_at IS NULL` vào mọi query —
   * Drizzle không có khái niệm đó nên ta viết tường minh.
   */
  private async findById(id: string): Promise<HandoutRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(handoutDefinitions)
      .where(and(eq(handoutDefinitions.id, id), isNull(handoutDefinitions.deletedAt)));
    return rows[0] ? toRecord(rows[0]) : null;
  }

  /**
   * List handout catalog ma counselor duoc thay:
   *  - Tat ca `scope='global'` (admin/seed template).
   *  - `scope='personal'` va `createdById = actorId` (cua chinh counselor).
   *
   * Khong tra `scope='personal'` cua counselor khac (privacy).
   *
   * @param actorId - id cua counselor dang goi
   */
  async listForCounselor(actorId: string): Promise<HandoutRecord[]> {
    const rows = await this.db
      .select()
      .from(handoutDefinitions)
      .where(
        and(
          // Soft delete: loại row đã xoá khỏi mọi truy vấn.
          isNull(handoutDefinitions.deletedAt),
          or(
            eq(handoutDefinitions.scope, 'global'),
            and(
              eq(handoutDefinitions.scope, 'personal'),
              eq(handoutDefinitions.createdById, actorId),
            ),
          ),
        ),
      )
      .orderBy(asc(handoutDefinitions.scope), asc(handoutDefinitions.title));

    return rows.map(toRecord);
  }

  /**
   * Lay 1 handout theo id, kiem tra counselor co quyen xem khong.
   *
   * Counselor xem duoc neu: global HOAC (personal AND createdById = actorId).
   */
  async getByIdForCounselor(id: string, actorId: string): Promise<HandoutRecord> {
    const handout = await this.findById(id);
    if (!handout) throw AppError.notFound('handout');
    if (handout.scope === 'personal' && handout.createdById !== actorId) {
      throw AppError.forbidden('Bạn không có quyền xem bài tập cá nhân của tham vấn viên khác');
    }
    return handout;
  }

  /**
   * Counselor tao handout ca nhan moi.
   *
   * Luon set `scope='personal'` va `createdById=actorId` (counselor khong
   * the tao global template — chi admin qua contentAdmin moi tao duoc).
   */
  async createPersonal(actorId: string, input: HandoutCatalogInput): Promise<HandoutRecord> {
    this.validateFields(input.fields);
    this.validateLayout(input.layout, input.fields);
    const now = new Date().toISOString();
    const rows = await this.db
      .insert(handoutDefinitions)
      .output()
      .values({
        id: newHandoutId(),
        title: input.title,
        category: input.category ?? 'general',
        duration: input.duration ?? null,
        source: input.source ?? null,
        description: input.description ?? null,
        // `fields` là `ntext` → lưu JSON string. TypeORM tự serialize nhờ
        // `simple-json`, Drizzle thì ta làm thủ công (xem `toRecord` cho chiều đọc).
        fields: serializeHandoutFields(input.fields, input.layout),
        scope: 'personal',
        createdById: actorId,
        version: 1,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      });

    const row = rows[0];
    if (!row) {
      throw new Error('[handout-catalog] INSERT returned no row');
    }
    return toRecord(row);
  }

  /**
   * Counselor sua handout.
   *
   * Quyen sua:
   *  - Global: chi admin (block counselor ngay tra truoc).
   *  - Personal: chi owner (createdById = actorId).
   */
  async updateForCounselor(
    id: string,
    actorId: string,
    patch: Partial<HandoutCatalogInput>,
    actorRole: Role,
  ): Promise<HandoutRecord> {
    const existing = await this.findById(id);
    if (!existing) throw AppError.notFound('handout');
    if (existing.scope === 'global' && actorRole !== 'admin') {
      throw AppError.forbidden('Chỉ quản trị viên mới được sửa bài tập dùng chung');
    }
    if (existing.scope === 'personal' && existing.createdById !== actorId) {
      throw AppError.forbidden('Chỉ được sửa bài tập cá nhân của chính mình');
    }
    if (patch.fields !== undefined) this.validateFields(patch.fields);
    if (patch.layout !== undefined || patch.fields !== undefined) {
      // Patch có thể chỉ đổi một trong hai: validate layout với field hiện tại
      // (hoặc field mới) để không lưu reference gãy.
      this.validateLayout(
        patch.layout !== undefined ? patch.layout : existing.layout,
        patch.fields !== undefined ? patch.fields : (existing.fields as HandoutFieldSchema[] | null),
      );
    }

    /**
     * Set **chỉ** field có trong `patch` — mô phỏng `repo.save(entity)` của
     * TypeORM vốn chỉ cập nhật field được gán.
     *
     * Nếu set toàn bộ (`title: patch.title ?? existing.title`) thì vẫn cho
     * kết quả giống nhau, nhưng dễ lộ bug khi patch `fields` bằng `null`:
     * `?? existing` sẽ **giữ lại** giá trị cũ thay vì xoá. Cách lộc theo
     * `patch.<field> !== undefined` xử lý đúng ca đó (null là "muốn xoá").
     */
    const updates: Partial<typeof handoutDefinitions.$inferInsert> = {
      version: existing.version + 1,
      updatedAt: new Date().toISOString(),
    };
    if (patch.title !== undefined) updates.title = patch.title;
    if (patch.category !== undefined) updates.category = patch.category;
    if (patch.duration !== undefined) updates.duration = patch.duration;
    if (patch.source !== undefined) updates.source = patch.source;
    if (patch.description !== undefined) updates.description = patch.description;
    if (patch.fields !== undefined || patch.layout !== undefined) {
      // Ghi lại cả envelope: layout đổi mà fields giữ nguyên vẫn phải lưu cùng.
      updates.fields = serializeHandoutFields(
        patch.fields !== undefined ? patch.fields : existing.fields,
        patch.layout !== undefined ? patch.layout : existing.layout,
      );
    }

    // MSSQL không có `RETURNING` — `.output()` = `OUTPUT INSERTED.*`.
    const rows = await this.db
      .update(handoutDefinitions)
      .set(updates)
      .where(eq(handoutDefinitions.id, id))
      .output();

    const row = rows[0];
    if (!row) {
      // Race: row bị xoá cứng giữa lúc đọc và lúc update.
      throw new Error(`[handout-catalog] No row found for id=${id} to update`);
    }
    return toRecord(row);
  }

  /**
   * Counselor xoa handout. Personal: soft delete qua `deleted_at`.
   * Global: counselor khong duoc xoa (tra 403).
   */
  async softDeleteForCounselor(id: string, actorId: string, actorRole: Role): Promise<void> {
    const existing = await this.findById(id);
    if (!existing) throw AppError.notFound('handout');
    if (existing.scope === 'global' && actorRole !== 'admin') {
      throw AppError.forbidden('Chỉ quản trị viên mới được xóa bài tập dùng chung');
    }
    if (existing.scope === 'personal' && existing.createdById !== actorId) {
      throw AppError.forbidden('Chỉ được xóa bài tập cá nhân của chính mình');
    }

    // TypeORM `softRemove()` chỉ gán `deleted_at` (không xoá vật lý) — Drizzle
    // không có soft delete tích hợp nên ta UPDATE tường minh.
    const now = new Date().toISOString();
    await this.db
      .update(handoutDefinitions)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(handoutDefinitions.id, id));
  }

  /**
   * Validate fields[] co shape hop le truoc khi ghi.
   *
   * Rang buoc: moi field co `id` (string, khong rong), `label` (string, khong
   * rong), `type` (enum). `options` chi can khi type la select/radio/...
   *
   * Muc dich: chan counselor nhap nham linh tinh (vd `{ fields: 'abc' }`)
   * gay crash luc client render form.
   */
  private validateFields(fields: HandoutFieldSchema[] | null | undefined): void {
    if (fields === null || fields === undefined) return;
    if (!Array.isArray(fields)) {
      throw AppError.validation({ fields: typeof fields }, 'Danh sách trường phải là mảng');
    }
    if (fields.length > MAX_HANDOUT_FIELDS) {
      throw AppError.validation(
        { count: fields.length, max: MAX_HANDOUT_FIELDS },
        `Tối đa ${MAX_HANDOUT_FIELDS} trường trong một bài tập`,
      );
    }
    const allowedTypes = new Set([
      'text',
      'textarea',
      'number',
      'select',
      'radio',
      'checkbox',
      'multiselect',
    ]);
    for (let i = 0; i < fields.length; i += 1) {
      const f = fields[i];
      if (!f || typeof f !== 'object') {
        throw AppError.validation({ index: i }, `Trường thứ ${i} phải là đối tượng`);
      }
      if (typeof f.id !== 'string' || f.id.length === 0) {
        throw AppError.validation(
          { index: i, id: f.id },
          `Trường ${i}: mã định danh phải là chuỗi không rỗng`,
        );
      }
      if (typeof f.label !== 'string' || f.label.length === 0) {
        throw AppError.validation(
          { index: i, id: f.id },
          `Trường ${i}: nhãn phải là chuỗi không rỗng`,
        );
      }
      if (typeof f.type !== 'string' || !allowedTypes.has(f.type)) {
        throw AppError.validation(
          { index: i, type: f.type, allowed: [...allowedTypes] },
          `Trường ${i}: loại không hợp lệ`,
        );
      }
      if (f.options !== undefined) {
        if (!Array.isArray(f.options)) {
          throw AppError.validation(
            { index: i },
            `Trường ${i}: danh sách lựa chọn phải là mảng nếu có`,
          );
        }
        if (f.options.length > MAX_FIELD_OPTIONS) {
          throw AppError.validation(
            { index: i, count: f.options.length, max: MAX_FIELD_OPTIONS },
            `Trường ${i}: tối đa ${MAX_FIELD_OPTIONS} lựa chọn`,
          );
        }
        const tooLong = f.options.find((option) => typeof option !== 'string' || option.length > MAX_FIELD_OPTION_LENGTH);
        if (tooLong !== undefined) {
          throw AppError.validation(
            { index: i, option: tooLong, max: MAX_FIELD_OPTION_LENGTH },
            `Trường ${i}: mỗi lựa chọn tối đa ${MAX_FIELD_OPTION_LENGTH} ký tự`,
          );
        }
      }
    }
    // id phai duy nhat trong cung 1 form (tranh trung khi render).
    const seen = new Set<string>();
    for (const f of fields) {
      if (seen.has(f.id)) {
        throw AppError.validation({ id: f.id }, `Trung field id "${f.id}"`);
      }
      seen.add(f.id);
    }
  }

  /**
   * Validate layout bảng trước khi ghi.
   *
   * Mọi id trong `tables[].columns[].id` và `tables[].rows[].cells[]` phải là
   * field id phẳng của chính handout đó, và id phải duy nhất trong toàn layout
   * (không lặp giữa các bảng) — FE dựng form theo `fieldId` duy nhất.
   */
  private validateLayout(
    layout: WorksheetLayout | null | undefined,
    fields: HandoutFieldSchema[] | null | undefined,
  ): void {
    if (layout === null || layout === undefined) return;
    try {
      parseWorksheetLayout(
        layout,
        (fields ?? []).map((field) => field.id),
      );
    } catch (error) {
      throw AppError.validation(
        { layout: error instanceof Error ? error.message : 'layout' },
        'Bố cục bảng worksheet không hợp lệ.',
      );
    }
  }
}

/** Row thô của Drizzle — `fields` là JSON string, timestamp là ISO string. */
type HandoutRow = typeof handoutDefinitions.$inferSelect;

/**
 * Parse row thô Drizzle → `HandoutRecord` mà tầng trên dùng.
 *
 * `fields` nằm trong cột `ntext` nên là **chuỗi JSON**. TypeORM `simple-json`
 * tự parse, Drizzle thì không — ta parse ở đây.
 *
 * Vì sao parse lỗi → `null` (nuốt) thay vì ném:
 * - `validateFields()` chặn dữ liệu sai **lúc ghi**, nhưng dữ liệu có thể
 *   đã tồn tại từ trước khi hàng rào này có, hoặc admin sửa trực tiếp
 *   trong DB. Ném lỗi ở đây sẽ làm **GET /handout-catalog sập** vì 1 row
 *   hỏng — tệ hơn nhiều so với trả `fields: null` cho row đó.
 */
function toRecord(row: HandoutRow): HandoutRecord {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    duration: row.duration,
    source: row.source,
    description: row.description,
    ...parseHandoutFields(row.fields),
    fileUrl: row.fileUrl,
    fileName: row.fileName,
    fileSize: row.fileSize,
    fileMime: row.fileMime,
    scope: row.scope as 'global' | 'personal',
    createdById: row.createdById,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** ID cho row mới — giữ prefix `hd-` cho đồng nhất với seed hiện có. */
function newHandoutId(): string {
  return `hd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
