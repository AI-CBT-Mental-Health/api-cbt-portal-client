import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

@Entity('partners')
export class Partner extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 255 })
  name!: string;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  logo!: string | null;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  url!: string | null;
}
