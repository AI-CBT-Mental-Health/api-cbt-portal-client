/**
 * SessionRecordingService — lưu bản ghi cuộc gọi **idempotent theo `callId`**.
 *
 * ## Vì sao cần idempotent
 *
 * `prepareSessionRecording` chạy ở CẢ 2 đầu cuộc gọi (client + bác sĩ) với
 * **cùng 1 `callId`** → cùng 1 file được upload 2 lần. Nếu mỗi lần upload
 * đều INSERT thì timeline chat sẽ có 2 row cho 1 cuộc gọi.
 *
 * Yêu cầu: **1 row `session_recordings` cho mỗi `callId`**, chịu được 2
 * request chạy ĐỒNG THỜI (2 peer upload cùng lúc khi cuộc gọi kết thúc).
 *
 * ## Cơ chế
 *
 * MSSQL **không có** `ON CONFLICT`/`ON DUPLICATE KEY` (xem Context7
 * `/drizzle-team/drizzle-orm-docs` → `mssql/insert.mdx`). Dùng `MERGE` +
 * transaction `serializable`:
 *
 * - `MERGE` với `WITH (HOLDLOCK)` trên target ⇒ chỉ 1 transaction được quyền
 *   tiến vào vùng "chưa có row cho `call_id`", transaction còn lại bị chờ
 *   (lock escalation) rồi thấy row đã có ⇒ không insert lần 2.
 * - `serializable` chặn phantom ⇒ 2 transaction đọc cùng range rỗng không
 *   cùng kết luận "chưa có".
 *
 * `MERGE` trả về `id` + cờ `inserted` ⇒ caller biết mình vừa tạo mới hay
 * đang gặp lại bản ghi đã có (trả về id cũ, HTTP 200 thay vì 201).
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { and, eq } from 'drizzle-orm';

import type { Db } from '../../../database/db.js';
import { sessionRecordings } from '../../../database/drizzle/schema.js';
import { rawRows } from '../../../database/drizzle/mssqlResult.js';
import type { MsSqlSelectBuilder, SelectedFields } from 'drizzle-orm/mssql-core';

export interface SaveRecordingInput {
  /** Room (phòng phiên) chứa cuộc gọi. */
  roomId: string;
  /** Id cuộc gọi — khóa idempotent. */
  callId: string;
  /** User đã upload. */
  uploadedBy: string;
  mime: string;
  durationSeconds: number;
  audio: Buffer;
}

export interface SaveRecordingResult {
  /** Id của bản ghi (mới tạo hoặc đã tồn tại). */
  id: string;
  /** `true` nếu lần này tạo bản ghi mới. */
  created: boolean;
}

/** Row của `MERGE` — `inserted` = 1 khi statement `WHEN NOT MATCHED` chạy. */
interface MergeRow {
  id: string;
  inserted: number;
}

/**
 * Executor tối thiểu cho truy vấn đọc — tương thích cả `Db` lẫn
 * transaction (`tx`) của Drizzle MSSQL.
 *
 * ## Vì sao không dùng `Db` cho `tx`
 *
 * `Db` = `MsSqlDatabase & { $client: AutoPool }` còn `tx` là
 * `MsSqlTransaction` (extends `MsSqlDatabase`, **không** có `$client`).
 * Nên `tx` không gán được cho tham số kiểu `Db` — phải ép `as unknown as Db`
 * để compile, mà ép kiểu như vậy là che mất hợp đồng thật của API.
 *
 * Interface này chỉ giữ phần `select()` mà `findExisting` dùng — thứ mà cả
 * hai đều có **cùng chữ ký** (`MsSqlSelectBuilder`), nên không cần ép kiểu.
 */
interface RecordingQueryExecutor {
  select<TSelection extends SelectedFields>(
    fields: TSelection,
  ): MsSqlSelectBuilder<TSelection, any>;
}

export class SessionRecordingService {
  constructor(private readonly db: Db) {}

  /**
   * Lưu bản ghi cho 1 `callId` — idempotent.
   *
   * @returns `created: true` nếu tạo mới; `created: false` + `id` của bản ghi
   *          đã tồn tại nếu `callId` này đã được upload trước đó.
   */
  async save(input: SaveRecordingInput): Promise<SaveRecordingResult> {
    const id = randomUUID();

    return this.db.transaction(
      async (tx) => {
        // MERGE là nguồn sự thật duy nhất — KHÔNG select trước rồi insert
        // (select-then-insert vẫn race khi 2 request chạy đồng thời).
        const result = await tx.execute(sql`
          MERGE session_recordings WITH (HOLDLOCK) AS target
          USING (SELECT ${input.callId} AS call_id) AS src
            ON target.call_id = src.call_id AND target.room_id = ${input.roomId}
          WHEN NOT MATCHED THEN
            INSERT (id, room_id, call_id, uploaded_by, mime, audio, duration_seconds, created_at)
            VALUES (${id}, ${input.roomId}, ${input.callId}, ${input.uploadedBy},
                    ${input.mime}, ${input.audio}, ${input.durationSeconds},
                    SYSUTCDATETIME())
          OUTPUT inserted.id AS id, CASE WHEN $action = 'INSERT' THEN 1 ELSE 0 END AS inserted;
        `);

        const rows = rawRows<MergeRow>(result);
        const row = rows[0];
        if (!row) {
          // MERGE không trả row ⇒ không có gì được insert (row đã tồn tại
          // từ trước và target đã match) → đọc lại id bản ghi hiện có.
          const existing = await this.findExisting(tx, input.roomId, input.callId);
          return existing
            ? { id: existing.id, created: false }
            : { id, created: true };
        }
        return { id: row.id, created: Number(row.inserted) === 1 };
      },
      { isolationLevel: 'serializable' },
    );
  }

  /** Đọc bản ghi đã tồn tại theo `(roomId, callId)`. */
  async findExisting(
    db: RecordingQueryExecutor,
    roomId: string,
    callId: string,
  ): Promise<{ id: string; durationSeconds: number; mime: string } | null> {
    const rows = await db
      .select({
        id: sessionRecordings.id,
        durationSeconds: sessionRecordings.durationSeconds,
        mime: sessionRecordings.mime,
      })
      .top(1)
      .from(sessionRecordings)
      .where(
        and(eq(sessionRecordings.roomId, roomId), eq(sessionRecordings.callId, callId)),
      );
    return rows[0] ?? null;
  }
}
