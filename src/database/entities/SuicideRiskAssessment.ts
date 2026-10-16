import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import type { RiskLevel } from '../../config/constants.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * Danh gia nguy co tu sat theo C-SSRS.
 *
 * Provider Guide p.57: BAT BUOC danh gia y tuong / ly dinh / ke hoach /
 * tuyet vong ngay tu intake va theo doi lien tuc trong suot trieu trinh.
 * Day la bang quan trong nhat ve mat an toan — khong duoc bo qua.
 */
@Entity('suicide_risk_assessments')
@Index(['clientId', 'assessedAt'])
@Index(['riskLevel'])
export class SuicideRiskAssessment extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  /** Y tuong tu sat trong 30 ngay qua. */
  @Column({ type: 'bit', default: false })
  ideation!: boolean;

  /** Ly do con song — ly do de khong tu sat. */
  @Column({ type: 'bit', default: false })
  reasonsForLiving!: boolean;

  /** Co ly dinh khong. */
  @Column({ type: 'bit', default: false })
  intent!: boolean;

  /** Co ke hoach cu the khong. */
  @Column({ type: 'bit', default: false })
  plan!: boolean;

  /** Cam giac tuyet vong. */
  @Column({ type: 'bit', default: false })
  hopelessness!: boolean;

  /** Ly do cho suyet vong — chi tiet simple-json. */
  @Column({ name: 'reasons_for_hopelessness', type: 'simple-json', nullable: true })
  reasonsForHopelessness!: string[] | null;

  @Column({ name: 'risk_level', type: 'nvarchar', length: 16 })
  riskLevel!: RiskLevel;

  @Column({ name: 'assessed_by', type: 'nvarchar', length: 64 })
  assessedById!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'assessed_by' })
  assessedBy!: Relation<User>

  @Column({ name: 'assessed_at', type: 'datetime2' })
  assessedAt!: Date;

  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  @Column({ type: 'nvarchar', length: 2000, nullable: true })
  notes!: string | null;
}
