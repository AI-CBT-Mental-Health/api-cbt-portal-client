import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/**
 * NotificationLog — audit trail cho moi lan dispatch.
 *
 * ADR-002 §3.3 (Phase 9):
 * - 1 row / channel / dispatch attempt. Neu dispatch 3 channels (in-app + email + push) → 3 rows.
 * - Status flow: queued → sent → delivered / failed / bounced.
 * - `providerId` de debug voi SendGrid / SMTP / web-push service.
 *
 * KHONG luu noi dung message (chi metadata + event type) de tranh PHI trong log.
 */
@Entity('notification_logs')
@Index(['userId', 'createdAt'])
@Index(['eventType', 'channel', 'status'])
export class NotificationLog extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64 })
  userId!: string;

  @Column({ name: 'event_type', type: 'nvarchar', length: 64 })
  eventType!: string;

  @Column({ name: 'channel', type: 'nvarchar', length: 16 })
  channel!: 'in_app' | 'email' | 'sms' | 'web_push';

  @Column({ name: 'status', type: 'nvarchar', length: 16, default: 'queued' })
  status!: 'queued' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'skipped';

  @Column({ name: 'provider_id', type: 'nvarchar', length: 256, nullable: true })
  providerId!: string | null;

  @Column({ name: 'error_message', type: 'nvarchar', length: 1000, nullable: true })
  errorMessage!: string | null;

  @Column({ name: 'sent_at', type: 'datetime2', nullable: true })
  sentAt!: Date | null;

  @Column({ name: 'delivered_at', type: 'datetime2', nullable: true })
  deliveredAt!: Date | null;
}
