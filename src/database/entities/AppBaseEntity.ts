import {
  BaseEntity,
  CreateDateColumn,
  DeleteDateColumn,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Base cho tat ca entity.
 *
 * PK la chuoi co prefix khop voi frontend (c-001, t-001, ses-001, ex-001...)
 * de seed va don doi duoc ma dinh danh, va de frontend co the doi chieu
 * ma dinh danh giua API response va JSON cu.
 *
 * Naming strategy la snake_case (xem data-source.ts).
 */
export abstract class AppBaseEntity extends BaseEntity {
  @PrimaryColumn({ type: 'nvarchar', length: 64 })
  id!: string;

  @CreateDateColumn({ name: 'created_at', type: 'datetime2' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime2' })
  updatedAt!: Date;

  /** Soft delete cho bang lam sang. KHONG dung cho bang noi dung. */
  @DeleteDateColumn({ name: 'deleted_at', type: 'datetime2', nullable: true })
  deletedAt!: Date | null;
}
