import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AddTerminateFieldsToConnectionRequests — them cot `terminate_reason` +
 * `terminated_by` de ho tro flow "ngat ket noi" sau khi counselor da accept.
 *
 * Workflow moi:
 *  - Sau khi request status='accepted' va client_profiles.assigned_counselor_id
 *    duoc set, client hoac therapist co the terminate:
 *    1. Request status -> 'terminated'
 *    2. assigned_counselor_id -> NULL
 *    3. Audit row action='terminate' voi metadata
 *
 * Phan biet voi 'cancelled':
 *  - 'cancelled' = client rut request pending (chua duoc counselor phan hoi).
 *  - 'terminated' = sau khi accept, 1 trong 2 ben chu dong ngat ket noi.
 *
 * Status enum duoc mo rong them 'terminated' nhung luu nvarchar(20) nen khong
 * can ALTER COLUMN — chi can cho phep string moi xuat hien trong data.
 *
 * @see docs/plans/mask_counselor_identity_1a20c83c.plan.md
 */
export class AddTerminateFieldsToConnectionRequests1790000000000 implements MigrationInterface {
  name = 'AddTerminateFieldsToConnectionRequests1790000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Bo sung cot moi (nullable, khong pha data cu).
    await queryRunner.query(`
      ALTER TABLE connection_requests ADD
        terminate_reason nvarchar(500) NULL,
        terminated_by    nvarchar(16)  NULL
    `);

    // 2. Mo rong CHECK constraint CK_cr_status de cho phep 'terminated'.
    //    Status duoc luu nvarchar (khong dung enum) nen constraint cung phai
    //    duoc cap nhat de them gia tri moi.
    await queryRunner.query(`
      ALTER TABLE connection_requests DROP CONSTRAINT CK_cr_status;
      ALTER TABLE connection_requests ADD CONSTRAINT CK_cr_status
        CHECK (status IN ('pending','accepted','declined','cancelled','terminated'));
    `);

    // 3. archive.connection_requests: them cot moi de retention job copy duoc
    //    terminate_reason + terminated_by khi archive row.
    await queryRunner.query(`
      ALTER TABLE archive.connection_requests ADD
        terminate_reason nvarchar(500) NULL,
        terminated_by    nvarchar(16)  NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 1. archive
    await queryRunner.query(`
      ALTER TABLE archive.connection_requests DROP COLUMN terminated_by;
    `);
    await queryRunner.query(`
      ALTER TABLE archive.connection_requests DROP COLUMN terminate_reason;
    `);

    // 2. Restore CHECK constraint cu (chi 4 status).
    await queryRunner.query(`
      ALTER TABLE connection_requests DROP CONSTRAINT CK_cr_status;
      ALTER TABLE connection_requests ADD CONSTRAINT CK_cr_status
        CHECK (status IN ('pending','accepted','declined','cancelled'));
    `);

    // 3. Bo cot terminate
    await queryRunner.query(`
      ALTER TABLE connection_requests DROP COLUMN terminated_by;
    `);
    await queryRunner.query(`
      ALTER TABLE connection_requests DROP COLUMN terminate_reason;
    `);
  }
}
