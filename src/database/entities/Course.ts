import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/** Khuong giao duc trucuyen. */
@Entity('courses')
export class Course extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  subtitle!: string | null;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  image!: string | null;

  /** Cloudinary publicId cho ảnh khoá học. */
  @Column({ name: 'image_public_id', type: 'nvarchar', length: 200, nullable: true })
  imagePublicId!: string | null;

  @Column({ type: 'int', default: 0 })
  price!: number;

  @Column({ name: 'price_label', type: 'nvarchar', length: 100, nullable: true })
  priceLabel!: string | null;

  @Column({ name: 'original_price', type: 'nvarchar', length: 100, nullable: true })
  originalPrice!: string | null;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  category!: string | null;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  level!: string | null;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  description!: string | null;

  @Column({ type: 'simple-json', nullable: true })
  outcomes!: string[] | null;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  duration!: string | null;

  @Column({ type: 'int', nullable: true })
  sessions!: number | null;

  @Column({ type: 'bit', default: false })
  certificate!: boolean;

  @Column({ type: 'bit', default: false })
  featured!: boolean;

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64, nullable: true })
  counselorId!: string | null;
}
