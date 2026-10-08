/**
 * @file DeletionRequest — User yêu cầu xóa tài khoản theo ND 13/2023 Điều 11.
 *
 * Flow:
 * 1. POST /api/v1/account/request-deletion  → status='pending' + token (email confirm).
 * 2. User click link trong email (FE confirm) → POST /api/v1/account/confirm-deletion  → status='confirmed'.
 * 3. Sau 7 ngày cooling-off, cron (hoặc manual) chạy anonymize() → status='completed' + user PII redaction.
 *
 * Neu user huy trong 7 ngay: status='cancelled'.
 */
import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

@Entity('deletion_requests')
@Index(['userId', 'status'])
@Index(['confirmToken'])
@Index(['scheduledDeletionAt', 'status'])
export class DeletionRequest extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64 })
  userId!: string;

  /** 'pending' | 'confirmed' | 'completed' | 'cancelled' */
  @Column({ type: 'nvarchar', length: 16, default: 'pending' })
  status!: 'pending' | 'confirmed' | 'completed' | 'cancelled';

  /** Ly do user dua ra (optional). */
  @Column({ name: 'reason', type: 'nvarchar', length: 1000, nullable: true })
  reason!: string | null;

  /** Token confirm gui qua email (32-byte hex). */
  @Column({ name: 'confirm_token', type: 'nvarchar', length: 128, unique: true })
  confirmToken!: string;

  /** Thoi diem user confirm (chuyen sang 'confirmed'). */
  @Column({ name: 'confirmed_at', type: 'datetime2', nullable: true })
  confirmedAt!: Date | null;

  /** Sau khi confirm + 7 ngay. Cron se quet row status='confirmed' AND scheduledDeletionAt < now(). */
  @Column({ name: 'scheduled_deletion_at', type: 'datetime2', nullable: true })
  scheduledDeletionAt!: Date | null;

  /** Thoi diem thuc su anonymize thanh cong. */
  @Column({ name: 'completed_at', type: 'datetime2', nullable: true })
  completedAt!: Date | null;

  /** Thoi diem user huy yeu cau. */
  @Column({ name: 'cancelled_at', type: 'datetime2', nullable: true })
  cancelledAt!: Date | null;
}
