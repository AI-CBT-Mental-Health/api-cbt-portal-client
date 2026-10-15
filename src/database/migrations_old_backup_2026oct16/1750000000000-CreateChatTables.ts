import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateChatTables — bang chat real-time giua client va counselor.
 *
 * ADR-002 §3.2 (alias per-conversation) + §4.1:
 * - `chat_threads`: 1 thread cho 1 cap (client, counselor). Alias deterministic
 *   tu seed = "client:<id>:counselor:<id>" (HMAC-SHA256).
 * - `chat_messages`: message trong 1 thread. Phase 7 luu plaintext (body).
 *   Phase 8 se NULL body, chi luu ciphertext/nonce/sender_pubkey_id.
 *
 * Quy tac SQL Server:
 * - `nvarchar` cho cot text.
 * - FK NO ACTION (khong cascade) de tranh cycle voi users.
 * - FK thread CASCADE (messages di theo thread khi xoa).
 * - Soft delete qua `deleted_at` (app layer tu handle).
 */
export class CreateChatTables1750000000000 implements MigrationInterface {
  name = 'CreateChatTables1750000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── chat_threads ──────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE chat_threads (
        id                      nvarchar(64)   NOT NULL,
        client_id               nvarchar(64)   NOT NULL,
        counselor_id            nvarchar(64)   NOT NULL,
        client_alias            nvarchar(16)   NOT NULL,
        last_message_at         datetime2      NULL,
        client_unread_count     int            NOT NULL CONSTRAINT DF_ct_client_unread DEFAULT 0,
        counselor_unread_count  int            NOT NULL CONSTRAINT DF_ct_counselor_unread DEFAULT 0,
        archived_at             datetime2      NULL,
        created_at              datetime2      NOT NULL CONSTRAINT DF_ct_created_0000 DEFAULT SYSUTCDATETIME(),
        updated_at              datetime2      NOT NULL CONSTRAINT DF_ct_updated_0000 DEFAULT SYSUTCDATETIME(),
        deleted_at              datetime2      NULL,
        CONSTRAINT PK_chat_threads PRIMARY KEY (id),
        CONSTRAINT FK_chat_threads_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT FK_chat_threads_counselor FOREIGN KEY (counselor_id) REFERENCES users(id) ON DELETE NO ACTION
      )
    `);

    // Index phuc vu 2 query chinh:
    // 1. GET /chat/threads (client) — filter (client_id) + sort (last_message_at).
    // 2. GET /chat/threads (counselor) — filter (counselor_id) + sort (last_message_at).
    await queryRunner.query(`
      CREATE INDEX IX_chat_threads_client
      ON chat_threads (client_id, last_message_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_chat_threads_counselor
      ON chat_threads (counselor_id, last_message_at DESC)
    `);

    // Unique: 1 active thread per (client, counselor) pair.
    // Soft-deleted rows co deleted_at != NULL nen khong violate unique.
    await queryRunner.query(`
      CREATE UNIQUE INDEX UQ_chat_threads_pair
      ON chat_threads (client_id, counselor_id, deleted_at)
      WHERE deleted_at IS NULL
    `);

    // ── chat_messages ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE chat_messages (
        id                  nvarchar(64)    NOT NULL,
        thread_id           nvarchar(64)    NOT NULL,
        sender_id           nvarchar(64)    NOT NULL,
        sender_role         nvarchar(16)    NOT NULL,
        body                nvarchar(4000)  NULL,      -- plaintext Phase 7, NULL Phase 8
        client_message_id   nvarchar(64)    NULL,      -- idempotency UUID from FE
        read_at             datetime2       NULL,
        -- Phase 8 nullable columns (nullable for Phase 7 backward compat):
        ciphertext          varbinary(8000) NULL,
        nonce               varbinary(24)   NULL,
        sender_pubkey_id    nvarchar(64)    NULL,
        created_at          datetime2       NOT NULL CONSTRAINT DF_cm_created DEFAULT SYSUTCDATETIME(),
        updated_at          datetime2       NOT NULL CONSTRAINT DF_cm_updated DEFAULT SYSUTCDATETIME(),
        deleted_at          datetime2        NULL,
        CONSTRAINT PK_chat_messages PRIMARY KEY (id),
        CONSTRAINT FK_chat_messages_thread FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE,
        CONSTRAINT FK_chat_messages_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT CK_cm_sender_role CHECK (sender_role IN ('client','counselor'))
      )
    `);

    // Index cho pagination: (thread_id, created_at DESC) — load history newest first.
    await queryRunner.query(`
      CREATE INDEX IX_chat_messages_thread_created
      ON chat_messages (thread_id, created_at DESC)
    `);

    // Filtered index cho idempotency check (chi index non-NULL rows).
    await queryRunner.query(`
      CREATE INDEX IX_chat_messages_client_msg_id
      ON chat_messages (client_message_id)
      WHERE client_message_id IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS IX_chat_messages_client_msg_id ON chat_messages');
    await queryRunner.query('DROP INDEX IF EXISTS IX_chat_messages_thread_created ON chat_messages');
    await queryRunner.query('DROP TABLE IF EXISTS chat_messages');
    await queryRunner.query('DROP INDEX IF EXISTS UQ_chat_threads_pair ON chat_threads');
    await queryRunner.query('DROP INDEX IF EXISTS IX_chat_threads_counselor ON chat_threads');
    await queryRunner.query('DROP INDEX IF EXISTS IX_chat_threads_client ON chat_threads');
    await queryRunner.query('DROP TABLE IF EXISTS chat_threads');
  }
}
