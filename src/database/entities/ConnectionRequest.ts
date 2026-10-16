import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * ConnectionRequest — yêu cầu kết nối giữa client ↔ counselor.
 *
 * Workflow:
 *  - `client` tạo request → status: pending
 *  - `counselor` accept → status: accepted, set `client_profiles.assigned_counselor_id`
 *    + cancel các pending khác của cùng client.
 *  - `counselor` decline → status: declined (kèm lý do).
 *  - `client` cancel trước khi counselor phản hồi → status: cancelled.
 *
 * Liên kết 1-n với User qua `client_id` và `counselor_id`. FK với users(id)
 * dùng ON DELETE NO ACTION (giống `client_profiles.assigned_counselor_id`)
 * — không cascade để tránh mất audit khi user bị xoá.
 *
 * Quyết định thiết kế (ADR-001 §4.1):
 *  - Không ghi thẳng vào `ClientProfile.assigned_counselor_id` mà duy trì entity
 *    riêng để audit + soft-cancel + workflow.
 */
@Entity('connection_requests')
@Index(['clientId', 'status'])
@Index(['counselorId', 'status'])
export class ConnectionRequest extends AppBaseEntity {
  @Column({ name: 'client_id', type: 'nvarchar', length: 64 })
  clientId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'client_id' })
  client!: Relation<User>

  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64 })
  counselorId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'counselor_id' })
  counselor!: Relation<User>

  @Column({ type: 'nvarchar', length: 20, default: 'pending' })
  status!: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'terminated';

  /**
   * Ly do terminate (set khi status='terminated'). Required khi terminate.
   * Phan biet voi 'cancelled' (client rut truoc khi counselor phan hoi).
   * - 'terminated' = sau khi accept, 1 trong 2 ben (client/therapist) chu
   *   dong ngat ket noi, assigned_counselor_id bi clear.
   */
  @Column({ name: 'terminate_reason', type: 'nvarchar', length: 500, nullable: true })
  terminateReason!: string | null;

  /** Nguoi terminate: 'client' | 'therapist'. Null neu chua terminate. */
  @Column({ name: 'terminated_by', type: 'nvarchar', length: 16, nullable: true })
  terminatedBy!: 'client' | 'therapist' | null;

  /** Lời nhắn từ client — optional. */
  @Column({ type: 'nvarchar', length: 1000, nullable: true })
  message!: string | null;

  /** Buổi hẹn đề xuất từ client — optional. */
  @Column({ name: 'proposed_at', type: 'datetime2', nullable: true })
  proposedAt!: Date | null;

  /** Thời điểm counselor phản hồi (accept/decline). */
  @Column({ name: 'responded_at', type: 'datetime2', nullable: true })
  respondedAt!: Date | null;

  /** Lý do counselor decline — required khi status='declined'. */
  @Column({ name: 'decline_reason', type: 'nvarchar', length: 500, nullable: true })
  declineReason!: string | null;

  /** ID buổi hẹn được tạo khi accept (Phase 4 hook LLM). */
  @Column({ name: 'session_id', type: 'nvarchar', length: 64, nullable: true })
  sessionId!: string | null;

  // ─── Phase 7.5: Q1 D+ Race Group ────────────────────────────────────────────

  /**
   * UUID nhom race — 3 requests cung 1 race (top-3 counselors).
   * Nullable: request don le (flow cu PLAN-001) khong co race group.
   */
  @Column({ name: 'race_group_id', type: 'nvarchar', length: 64, nullable: true })
  raceGroupId!: string | null;

  /**
   * Thoi diem timeout race.
   * Set khi `raceGroupId != null`. Mac dinh 2h sau khi tao race.
   */
  @Column({ name: 'race_expires_at', type: 'datetime2', nullable: true })
  raceExpiresAt!: Date | null;

  /**
   * Vi tri trong top-3 (1, 2, 3).
   * Hien thi UI counselor: "Top-1", "Top-2", "Top-3".
   */
  @Column({ name: 'race_position', type: 'int', nullable: true })
  racePosition!: number | null;
}
