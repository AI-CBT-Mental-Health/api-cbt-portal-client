import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

@Entity('articles')
@Index(['category'])
export class Article extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 100, default: 'Tổng quát' })
  category!: string;

  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  excerpt!: string | null;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  author!: string | null;

  /** So phut doc. */
  @Column({ name: 'read_time', type: 'int', default: 5 })
  readTime!: number;

  /** Timestamp goc tu JSON. */
  @Column({ type: 'bigint', nullable: true })
  ts!: string | null;

  @Column({ type: 'bit', default: true })
  published!: boolean;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  image!: string | null;

  /** Cloudinary publicId cho image bài viết. */
  @Column({ name: 'image_public_id', type: 'nvarchar', length: 200, nullable: true })
  imagePublicId!: string | null;

  /** HTML da sanitize truoc khi luu. */
  @Column({ type: 'nvarchar', length: 20000, nullable: true })
  body!: string | null;

  @Column({ type: 'nvarchar', length: 300, nullable: true })
  slug!: string | null;
}
