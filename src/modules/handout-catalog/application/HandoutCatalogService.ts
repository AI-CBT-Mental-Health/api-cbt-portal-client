/**
 * HandoutCatalogService — CRUD catalog schema cho counselor.
 *
 * Theo yeu cau "bai tap phai do bac si tao, khong duoc hardcode", moi
 * counselor tu tao/sua/xoa schema (form worksheet) cho caseload cua minh.
 * Admin/seed tao `global` template, moi counselor deu thay va copy.
 *
 * Phan biet voi `Exercise` (bai tap ca nhan gan cho 1 client): Exercise la
 * assignment, HandoutDefinition la schema catalog nhieu lan dung.
 */
import type { DataSource, Repository } from 'typeorm';
import { AppError } from '../../../core/errors/AppError.js';
import { HandoutDefinition } from '../../../database/entities/index.js';
import type { Role } from '../../../config/constants.js';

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
}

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
}

export class HandoutCatalogService {
  constructor(private readonly dataSource: DataSource) {}

  private repo(): Repository<HandoutDefinition> {
    return this.dataSource.getRepository(HandoutDefinition);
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
  async listForCounselor(actorId: string): Promise<HandoutDefinition[]> {
    return this.repo()
      .createQueryBuilder('h')
      .where('h.scope = :global', { global: 'global' })
      .orWhere('(h.scope = :personal AND h.createdById = :actorId)', {
        personal: 'personal',
        actorId,
      })
      .orderBy('h.scope', 'ASC')
      .addOrderBy('h.title', 'ASC')
      .getMany();
  }

  /**
   * Lay 1 handout theo id, kiem tra counselor co quyen xem khong.
   *
   * Counselor xem duoc neu: global HOAC (personal AND createdById = actorId).
   */
  async getByIdForCounselor(id: string, actorId: string): Promise<HandoutDefinition> {
    const handout = await this.repo().findOneBy({ id });
    if (!handout) throw AppError.notFound('handout');
    if (handout.scope === 'personal' && handout.createdById !== actorId) {
      throw AppError.forbidden('Ban khong co quyen xem handout ca nhan cua counselor khac');
    }
    return handout;
  }

  /**
   * Counselor tao handout ca nhan moi.
   *
   * Luon set `scope='personal'` va `createdById=actorId` (counselor khong
   * the tao global template — chi admin qua contentAdmin moi tao duoc).
   */
  async createPersonal(
    actorId: string,
    input: HandoutCatalogInput,
  ): Promise<HandoutDefinition> {
    this.validateFields(input.fields);
    const id = `hd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const entity = this.repo().create({
      id,
      title: input.title,
      category: input.category ?? 'general',
      duration: input.duration ?? null,
      source: input.source ?? null,
      description: input.description ?? null,
      fields: input.fields ?? null,
      scope: 'personal',
      createdById: actorId,
      version: 1,
    });
    return this.repo().save(entity);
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
  ): Promise<HandoutDefinition> {
    const existing = await this.repo().findOneBy({ id });
    if (!existing) throw AppError.notFound('handout');
    if (existing.scope === 'global' && actorRole !== 'admin') {
      throw AppError.forbidden('Chi admin moi sua duoc handout global');
    }
    if (existing.scope === 'personal' && existing.createdById !== actorId) {
      throw AppError.forbidden('Chi sua duoc handout ca nhan cua chinh minh');
    }
    if (patch.fields !== undefined) this.validateFields(patch.fields);

    if (patch.title !== undefined) existing.title = patch.title;
    if (patch.category !== undefined) existing.category = patch.category;
    if (patch.duration !== undefined) existing.duration = patch.duration;
    if (patch.source !== undefined) existing.source = patch.source;
    if (patch.description !== undefined) existing.description = patch.description;
    if (patch.fields !== undefined) existing.fields = patch.fields;
    existing.version += 1;

    return this.repo().save(existing);
  }

  /**
   * Counselor xoa handout. Personal: soft delete qua `deleted_at`.
   * Global: counselor khong duoc xoa (tra 403).
   */
  async softDeleteForCounselor(id: string, actorId: string, actorRole: Role): Promise<void> {
    const existing = await this.repo().findOneBy({ id });
    if (!existing) throw AppError.notFound('handout');
    if (existing.scope === 'global' && actorRole !== 'admin') {
      throw AppError.forbidden('Chi admin moi xoa duoc handout global');
    }
    if (existing.scope === 'personal' && existing.createdById !== actorId) {
      throw AppError.forbidden('Chi xoa duoc handout ca nhan cua chinh minh');
    }
    await this.repo().softRemove(existing);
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
      throw AppError.validation(
        { fields: typeof fields },
        'fields phai la mang',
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
        throw AppError.validation({ index: i }, `Field thu ${i} phai la object`);
      }
      if (typeof f.id !== 'string' || f.id.length === 0) {
        throw AppError.validation({ index: i, id: f.id }, `Field ${i}: id phai la string khong rong`);
      }
      if (typeof f.label !== 'string' || f.label.length === 0) {
        throw AppError.validation({ index: i, id: f.id }, `Field ${i}: label phai la string khong rong`);
      }
      if (typeof f.type !== 'string' || !allowedTypes.has(f.type)) {
        throw AppError.validation(
          { index: i, type: f.type, allowed: [...allowedTypes] },
          `Field ${i}: type khong hop le`,
        );
      }
      if (f.options !== undefined && !Array.isArray(f.options)) {
        throw AppError.validation({ index: i }, `Field ${i}: options phai la mang neu co`);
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
}