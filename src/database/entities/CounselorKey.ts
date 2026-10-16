import { Column, Entity, Index, JoinColumn, OneToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { User  } from './User.js';

/**
 * Counselor's X25519 + Ed25519 public keys cho E2E chat (Phase 8).
 *
 * LUY QUAN TRONG:
 * - KHONG luu private key tren server (chi counselor moi biet).
 * - `recoveryHash` = SHA256(BIP39 mnemonic) dung de verify recovery flow
 *   (counselor mat device, nhap 12 tu -> derive lai keypair -> gui pubKey + recoveryHash len BE).
 * - Moi khi counselor rotate key (forced re-setup), tao row moi, soft-delete cu qua
 *   `deletedAt` (giu audit trail).
 *
 * Schema doc: PLAN-002 §8.2.
 */
@Entity('counselor_keys')
@Index('UX_counselor_keys_counselor_id', ['counselorId'], { unique: true })
export class CounselorKey extends AppBaseEntity {
  /** FK -> users.id (counselor). 1 counselor : 1 active key. */
  @Column({ name: 'counselor_id', type: 'nvarchar', length: 64 })
  counselorId!: string;

  @OneToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'counselor_id' })
  counselor?: User;

  /** X25519 public key (32 bytes) — dung cho ECDH. */
  @Column({ name: 'public_key', type: 'varbinary', length: 32 })
  publicKey!: Buffer;

  /** Ed25519 public key (32 bytes) — dung de verify message signature. */
  @Column({ name: 'signing_public_key', type: 'varbinary', length: 32 })
  signingPublicKey!: Buffer;

  /** Thoi diem key duoc tao o client. */
  @Column({ name: 'key_creation', type: 'datetime2' })
  keyCreation!: Date;

  /** SHA256(mnemonic) — 32 bytes. Verify recovery. KHONG cho phep lay lai mnemonic tu hash. */
  @Column({ name: 'recovery_hash', type: 'varbinary', length: 32 })
  recoveryHash!: Buffer;

  /** Rotation timestamp (set khi admin reset hoac counselor doi key). */
  @Column({ name: 'rotated_at', type: 'datetime2', nullable: true })
  rotatedAt!: Date | null;

  /** Ly do rotation (admin_reset, manual_rotate, etc.). */
  @Column({ name: 'rotation_reason', type: 'nvarchar', length: 64, nullable: true })
  rotationReason!: string | null;
}
