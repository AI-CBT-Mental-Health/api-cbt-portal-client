import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

@Entity('partners')
export class Partner extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 255 })
  name!: string;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  logo!: string | null;

  /** Cloudinary publicId cho logo partner. */
  @Column({ name: 'image_public_id', type: 'nvarchar', length: 200, nullable: true })
  imagePublicId!: string | null;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  url!: string | null;

  /**
   * Loại đối tác: government / international / academic / association.
   * Thêm 2026-10-11 để TrustBadges ở FE render type label
   * (vd `Bộ Y tế` → `Chính phủ`). CHECK constraint mô phỏng enum vì SQL
   * Server không có native `enum`.
   */
  @Column({
    type: 'nvarchar',
    length: 50,
    nullable: true,
    default: 'association',
  })
  type!: 'government' | 'international' | 'academic' | 'association' | null;
}
