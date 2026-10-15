import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';

@Entity('refresh_tokens')
@Index(['userId'])
@Index(['tokenHash'], { unique: true })
export class RefreshToken extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'nvarchar', length: 64 })
  userId!: string;

  @ManyToOne('User', relationRef('refreshTokens'), { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: Relation<User>;

  /** SHA-256 cua token. KHONG luu ban ro. */
  @Column({ name: 'token_hash', type: 'nvarchar', length: 128, unique: true })
  tokenHash!: string;

  @Column({ name: 'expires_at', type: 'datetime2' })
  expiresAt!: Date;

  @Column({ name: 'revoked_at', type: 'datetime2', nullable: true })
  revokedAt!: Date | null;

  @Column({ name: 'user_agent', type: 'nvarchar', length: 500, nullable: true })
  userAgent!: string | null;

  @Column({ name: 'ip_address', type: 'nvarchar', length: 64, nullable: true })
  ipAddress!: string | null;
}
