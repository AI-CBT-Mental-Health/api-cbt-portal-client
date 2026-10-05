import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

@Entity('faq')
export class Faq extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 500 })
  question!: string;

  @Column({ type: 'nvarchar', length: 4000 })
  answer!: string;

  @Column({ type: 'int', default: 0 })
  position!: number;
}
