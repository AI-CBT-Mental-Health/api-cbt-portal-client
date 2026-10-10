import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

@Entity('testimonials')
export class Testimonial extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 255 })
  name!: string;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  role!: string | null;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  content!: string | null;

  @Column({ type: 'int', default: 5 })
  rating!: number;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  avatar!: string | null;

  /** Cloudinary publicId cho avatar testimonial. */
  @Column({ name: 'image_public_id', type: 'nvarchar', length: 200, nullable: true })
  imagePublicId!: string | null;
}
