import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

@Entity('how_it_works')
export class HowItWorksStep extends AppBaseEntity {
  @Column({ type: 'int', default: 0 })
  position!: number;

  @Column({ type: 'nvarchar', length: 500 })
  title!: string;

  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  description!: string | null;

  @Column({ type: 'nvarchar', length: 100, nullable: true })
  icon!: string | null;
}
