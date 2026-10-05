import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/** Chi so thong ke he thong. */
@Entity('platform_stats')
@Index(['key'], { unique: true })
export class PlatformStat extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 64 })
  key!: string;

  @Column({ type: 'int', default: 0 })
  value!: number;

  @Column({ type: 'nvarchar', length: 20, nullable: true })
  suffix!: string | null;

  @Column({ type: 'nvarchar', length: 255 })
  label!: string;

  @Column({ type: 'nvarchar', length: 255, nullable: true })
  source!: string | null;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  icon!: string | null;
}
