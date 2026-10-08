import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateCounselorKeysTable — luu X25519 + Ed25519 public key cho E2E chat (Phase 8).
 *
 * ADR-002 §8.2:
 * - `counselor_id`: 1 counselor : 1 active key (unique).
 * - `public_key`: X25519 32 bytes — ECDH voi client pubKey -> shared secret.
 * - `signing_public_key`: Ed25519 32 bytes — verify message signature.
 * - `recovery_hash`: SHA256(BIP39 mnemonic) 32 bytes — verify recovery flow.
 * - KHONG luu private key tren server (chi counselor biet).
 * - `rotated_at` + `rotation_reason`: track khi counselor/admin rotate.
 */
export class CreateCounselorKeysTable1750000002000 implements MigrationInterface {
  name = 'CreateCounselorKeysTable1750000002000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE counselor_keys (
        id                  nvarchar(64)   NOT NULL,
        counselor_id        nvarchar(64)   NOT NULL,
        public_key          varbinary(32)  NOT NULL,
        signing_public_key  varbinary(32)  NOT NULL,
        key_creation        datetime2      NOT NULL,
        recovery_hash       varbinary(32)  NOT NULL,
        rotated_at          datetime2      NULL,
        rotation_reason     nvarchar(64)   NULL,
        created_at          datetime2      NOT NULL CONSTRAINT DF_ck_created DEFAULT SYSUTCDATETIME(),
        updated_at          datetime2      NOT NULL CONSTRAINT DF_ck_updated DEFAULT SYSUTCDATETIME(),
        deleted_at          datetime2      NULL,
        CONSTRAINT PK_counselor_keys PRIMARY KEY (id),
        CONSTRAINT FK_counselor_keys_counselor FOREIGN KEY (counselor_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Unique 1-active-key-per-counselor (soft-deleted rows co deleted_at != NULL nen khong violate).
    await queryRunner.query(`
      CREATE UNIQUE INDEX UQ_counselor_keys_counselor_active
      ON counselor_keys (counselor_id, deleted_at)
      WHERE deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS UQ_counselor_keys_counselor_active ON counselor_keys');
    await queryRunner.query('DROP TABLE IF EXISTS counselor_keys');
  }
}
