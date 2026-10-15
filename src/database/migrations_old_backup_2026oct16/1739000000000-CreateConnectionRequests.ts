import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateConnectionRequests — bang workflow yeu cau ket noi client ↔ counselor.
 *
 * ADR-001 §4.1: them `connection_requests` de audit + workflow + soft-cancel
 * ma khong can sua `client_profiles.assigned_counselor_id` schema.
 *
 * Quy tac SQL Server (xem `mssql-typeorm`):
 * - `nvarchar` cho cot text → giu dau tieng Viet.
 * - Khong dung enum type → CHECK constraint tren cot varchar/nvarchar.
 * - Forward-only migration (chi chay `npm run migration:run` trong prod) nhung
 *   van co `down()` de rollback dev/staging.
 */
export class CreateConnectionRequests implements MigrationInterface {
  name = 'CreateConnectionRequests1739000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE connection_requests (
        id              nvarchar(64)   NOT NULL,
        client_id       nvarchar(64)   NOT NULL,
        counselor_id    nvarchar(64)   NOT NULL,
        status          nvarchar(20)   NOT NULL CONSTRAINT DF_cr_status DEFAULT 'pending',
        message         nvarchar(1000) NULL,
        proposed_at     datetime2      NULL,
        responded_at    datetime2      NULL,
        decline_reason  nvarchar(500)  NULL,
        session_id      nvarchar(64)   NULL,
        created_at      datetime2      NOT NULL CONSTRAINT DF_crq_created DEFAULT SYSUTCDATETIME(),
        updated_at      datetime2      NOT NULL CONSTRAINT DF_crq_updated DEFAULT SYSUTCDATETIME(),
        deleted_at      datetime2      NULL,
        CONSTRAINT PK_connection_requests PRIMARY KEY (id),
        -- NO ACTION (khong cascade): users co the cascade nhieu bang con (clients,
        -- counselors, ...) SQL Server 1785 chan ON DELETE CASCADE tren cycle.
        -- Giong pattern client_profiles.assigned_counselor_id.
        CONSTRAINT FK_connection_requests_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT FK_connection_requests_counselor FOREIGN KEY (counselor_id) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT CK_cr_status CHECK (status IN ('pending','accepted','declined','cancelled'))
      )
    `);

    // Index phuc vu 2 query chinh:
    // 1. GET /connection-requests/me (client) — filter theo (client_id, status).
    // 2. GET /connection-requests/inbox (therapist) — filter theo (counselor_id, status).
    await queryRunner.query(`
      CREATE INDEX IX_connection_requests_client_status
      ON connection_requests (client_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_connection_requests_counselor_status
      ON connection_requests (counselor_id, status)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS IX_connection_requests_counselor_status ON connection_requests');
    await queryRunner.query('DROP INDEX IF EXISTS IX_connection_requests_client_status ON connection_requests');
    await queryRunner.query('DROP TABLE IF EXISTS connection_requests');
  }
}
