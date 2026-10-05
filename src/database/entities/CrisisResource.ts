import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/** Duong day khanz cap. */
@Entity('crisis_resources')
@Index(['type'])
export class CrisisResource extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 255 })
  name!: string;

  @Column({ type: 'nvarchar', length: 100 })
  phone!: string;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  availability!: string | null;

  @Column({ type: 'simple-json', nullable: true })
  languages!: string[] | null;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  region!: string | null;

  @Column({ type: 'nvarchar', length: 32, default: 'crisis' })
  type!: 'crisis' | 'emergency' | 'psychological' | 'facility' | 'text';

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  description!: string | null;
}
