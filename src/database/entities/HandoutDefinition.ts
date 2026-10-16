import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/**
 * Handout definition — form worksheet catalog.
 *
 * Schema cua moi dang form (CBT worksheets) do counselor/admin tao qua API,
 * KHONG con hardcode phia FE. Moi row la 1 schema (title, fields, validation)
 * ma counselor co the gan cho client qua assignment o `Exercise` rieng.
 *
 * Phan loai theo `scope`:
 *  - `global` (mac dinh): template do admin seed, moi counselor deu thay.
 *  - `personal`: counselor ca nhan tu tao cho caseload cua minh, chi chinh
 *    counselor do thay/sua/xoa.
 *
 * `created_by_id` NULL + `scope='global'`: template he thong (seed, admin).
 * `created_by_id` NOT NULL + `scope='personal'`: counselor tu tao.
 */
@Entity('handout_definitions')
@Index(['category'])
@Index(['scope', 'createdById'])
export class HandoutDefinition extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ type: 'nvarchar', length: 100, default: 'general' })
  category!: string;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  duration!: string | null;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  source!: string | null;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  description!: string | null;

  /** Mang field schema: { id, label, type, options, required } */
  @Column({ type: 'simple-json', nullable: true })
  fields!: unknown[] | null;

  /** 'global' (admin) hoac 'personal' (counselor tu tao). */
  @Column({ type: 'nvarchar', length: 16, default: 'global' })
  scope!: 'global' | 'personal';

  /** NULL = template he thong (admin/seed). Co gia tri = counselor ca nhan. */
  @Column({ type: 'nvarchar', length: 64, nullable: true })
  createdById!: string | null;

  /** So version, moi lan PUT tang len 1. Cho optimistic lock sau nay. */
  @Column({ type: 'int', default: 1 })
  version!: number;
}
