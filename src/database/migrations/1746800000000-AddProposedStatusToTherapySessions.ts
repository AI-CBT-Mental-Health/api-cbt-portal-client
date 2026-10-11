/**
 * Phase 4: extend `therapy_sessions.status` enum thêm 'proposed' (slot AI-de xuat).
 *
 * Phase 4 slot picker (heuristic) tao session voi status='proposed' khi counselor
 * accept connection request. Counselor confirm/adjust sau roi moi PATCH thanh
 * 'scheduled' (hoac de proposed neu muon client confirm truoc).
 *
 * DB cu co `CK_ts_status CHECK (status IN (...,'no-show'))` nen can drop + recreate.
 */
import { type MigrationInterface, type QueryRunner } from 'typeorm';

export class AddProposedStatusToTherapySessions1746800000000
  implements MigrationInterface
{
  name = 'AddProposedStatusToTherapySessions1746800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE therapy_sessions DROP CONSTRAINT CK_ts_status`,
    );
    await queryRunner.query(
      `ALTER TABLE therapy_sessions ADD CONSTRAINT CK_ts_status
         CHECK (status IN ('scheduled','proposed','in_progress','completed','cancelled','no-show'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Neu co row 'proposed' thi khong rollback duoc — fail explicit.
    const hasProposed = (await queryRunner.query(
      `SELECT COUNT(*) AS cnt FROM therapy_sessions WHERE status = 'proposed'`,
    )) as Array<{ cnt: number }>;
    const proposedCount = hasProposed[0]?.cnt ?? 0;
    if (proposedCount > 0) {
      throw new Error(
        `Cannot rollback: ${proposedCount} session(s) still in 'proposed' status. ` +
          `Update or delete them first.`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE therapy_sessions DROP CONSTRAINT CK_ts_status`,
    );
    await queryRunner.query(
      `ALTER TABLE therapy_sessions ADD CONSTRAINT CK_ts_status
         CHECK (status IN ('scheduled','in_progress','completed','cancelled','no-show'))`,
    );
  }
}
