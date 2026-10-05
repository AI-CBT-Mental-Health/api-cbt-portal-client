import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/**
 * Handout definition — form worksheet tu Provider Guide.
 * `fields` giu nguyen mang `fields[]` tu handouts.json de khong phai viet lai
 * 17 form mot lan nua.
 */
@Entity('handout_definitions')
@Index(['category'])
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
}
