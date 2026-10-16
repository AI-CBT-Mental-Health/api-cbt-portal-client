import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/** Mood Log — theo doi tinh trang hang ngay. Giu dung thang 0-10 cua frontend. */
@Entity('mood_logs')
@Index(['clientId', 'loggedOn'])
export class MoodLog extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'logged_on', type: 'date' })
  loggedOn!: string;

  /** 0-10 */
  @Column({ type: 'int' })
  mood!: number;

  /** 0-10 */
  @Column({ type: 'int', nullable: true })
  energy!: number | null;

  /** 0-10 */
  @Column({ type: 'int', nullable: true })
  anxiety!: number | null;

  /** 0-10 */
  @Column({ type: 'int', nullable: true })
  sleep!: number | null;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  note!: string | null;
}
