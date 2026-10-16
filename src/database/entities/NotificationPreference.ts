import { Column, Entity, Index, JoinColumn, OneToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * NotificationPreference — moi user tuy chinh kenh nhan notification.
 *
 * ADR-002 §3.4 (Phase 9):
 * - emailEnabled: mac dinh true (BẬT).
 * - smsEnabled: mac dinh true nhung CHUA co SMS channel (Phase 9.3 sau).
 * - webPushEnabled: mac dinh true — user co the opt-out.
 * - inAppEnabled: mac dinh true — BẮT BUỘC true cho moi role.
 * - webPushSubscription: JSON luu PushSubscription tu browser (Phase 9.2).
 * - phoneNumber: E.164 format — Phase 9.3 (SMS).
 * - quietHoursStart/End: "22:00" / "07:00" — bypass cho crisis_alert.
 */
@Entity('notification_preferences')
@Index('UX_notification_preferences_user_id', ['userId'], { unique: true })
export class NotificationPreference extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64 })
  userId!: string;

  @OneToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ name: 'email_enabled', type: 'bit', default: true })
  emailEnabled!: boolean;

  @Column({ name: 'sms_enabled', type: 'bit', default: true })
  smsEnabled!: boolean;

  @Column({ name: 'web_push_enabled', type: 'bit', default: true })
  webPushEnabled!: boolean;

  @Column({ name: 'in_app_enabled', type: 'bit', default: true })
  inAppEnabled!: boolean;

  @Column({ name: 'phone_number', type: 'nvarchar', length: 20, nullable: true })
  phoneNumber!: string | null;

  @Column({ name: 'phone_verified_at', type: 'datetime2', nullable: true })
  phoneVerifiedAt!: Date | null;

  @Column({ name: 'quiet_hours_start', type: 'nvarchar', length: 5, nullable: true })
  quietHoursStart!: string | null;

  @Column({ name: 'quiet_hours_end', type: 'nvarchar', length: 5, nullable: true })
  quietHoursEnd!: string | null;

  /** PushSubscription JSON tu browser (Phase 9.2 web-push). */
  @Column({
    name: 'web_push_subscription',
    type: 'nvarchar',
    length: 4000,
    nullable: true,
  })
  webPushSubscription!: string | null;

  /** UI locale: 'vi' (default) hoặc 'en'. */
  @Column({ name: 'locale', type: 'nvarchar', length: 8, default: 'vi' })
  locale!: string;
}
