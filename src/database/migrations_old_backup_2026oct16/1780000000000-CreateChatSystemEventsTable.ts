import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateChatSystemEventsTable — persist system events (giao khoá học/quiz)
 * xuống DB thay vì in-memory.
 *
 * Lý do migrate:
 *  - Counselor reload page / server restart vẫn còn event → user thấy
 *    anchor "đã giao X" trong thread sau khi giao.
 *  - Audit: biết ai giao khi nào.
 *  - Pagination khi thread dài ngày.
 *
 * Tham chiếu: `ChatSystemEvent.ts` + `chat.routes.ts` (POST/GET
 * /chat/threads/:id/system-events).
 */
export class CreateChatSystemEventsTable1780000000000 implements MigrationInterface {
  name = 'CreateChatSystemEventsTable1780000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE chat_system_events (
        id              nvarchar(64)    NOT NULL,
        thread_id       nvarchar(64)    NOT NULL,
        kind            nvarchar(32)    NOT NULL,
        title           nvarchar(255)   NOT NULL,
        link_target     nvarchar(500)   NOT NULL,
        created_by      nvarchar(64)    NOT NULL,
        created_at      datetime2       NOT NULL CONSTRAINT DF_cse_created DEFAULT SYSUTCDATETIME(),
        updated_at      datetime2       NOT NULL CONSTRAINT DF_cse_updated DEFAULT SYSUTCDATETIME(),
        deleted_at      datetime2       NULL,
        CONSTRAINT PK_chat_system_events PRIMARY KEY (id),
        CONSTRAINT FK_cse_thread FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE,
        CONSTRAINT FK_cse_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT CK_cse_kind CHECK (kind IN ('curriculum','quiz'))
      )
    `);

    // Pagination + load theo thread.
    await queryRunner.query(`
      CREATE INDEX IX_chat_system_events_thread_created
      ON chat_system_events (thread_id, created_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS IX_chat_system_events_thread_created ON chat_system_events',
    );
    await queryRunner.query('DROP TABLE IF EXISTS chat_system_events');
  }
}
