import { Column, Entity, Index, OneToMany, OneToOne } from 'typeorm';
import type { Role, UserStatus } from '../../config/constants.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import { RefreshToken } from './RefreshToken.js';
import { ClientProfile } from './ClientProfile.js';
import { CounselorProfile } from './CounselorProfile.js';
import { SupervisorProfile } from './SupervisorProfile.js';
import { AdminProfile } from './AdminProfile.js';

@Entity('users')
@Index(['email'], { unique: true })
export class User extends AppBaseEntity {
  @Column({ type: 'nvarchar', length: 255, unique: true })
  email!: string;

  @Column({ name: 'password_hash', type: 'nvarchar', length: 255 })
  passwordHash!: string;

  @Column({ name: 'full_name', type: 'nvarchar', length: 255 })
  fullName!: string;

  @Column({ type: 'nvarchar', length: 20, nullable: true })
  phone!: string | null;

  @Column({ type: 'nvarchar', length: 500, nullable: true })
  avatar!: string | null;

  /** Cloudinary publicId cho avatar (vd 'avatars/1739-abc-ts-ha'). NULL nếu dùng URL ngoài. */
  @Column({ name: 'image_public_id', type: 'nvarchar', length: 200, nullable: true })
  imagePublicId!: string | null;

  @Column({ type: 'nvarchar', length: 20 })
  role!: Role;

  @Column({ type: 'nvarchar', length: 20, default: 'active' })
  status!: UserStatus;

  @Column({ name: 'failed_login_attempts', type: 'int', default: 0 })
  failedLoginAttempts!: number;

  @Column({ name: 'locked_until', type: 'datetime2', nullable: true })
  lockedUntil!: Date | null;

  @Column({ name: 'last_login_at', type: 'datetime2', nullable: true })
  lastLoginAt!: Date | null;

  @Column({ name: 'joined_at', type: 'datetime2', nullable: true })
  joinedAt!: Date | null;

  @OneToMany(() => RefreshToken, (token) => token.user)
  refreshTokens!: RefreshToken[];

  @OneToOne(() => ClientProfile, (profile) => profile.user)
  clientProfile!: ClientProfile | null;

  @OneToOne(() => CounselorProfile, (profile) => profile.user)
  counselorProfile!: CounselorProfile | null;

  @OneToOne(() => SupervisorProfile, (profile) => profile.user)
  supervisorProfile!: SupervisorProfile | null;

  @OneToOne(() => AdminProfile, (profile) => profile.user)
  adminProfile!: AdminProfile | null;
}
