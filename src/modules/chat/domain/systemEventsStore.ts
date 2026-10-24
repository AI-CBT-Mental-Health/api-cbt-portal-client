/**
 * @file ChatSystemEventsStore — persist system events xuộng DB thay vì
 * in-memory. Trước Phase 10 fix bug 2, store chỉ trong RAM → counselor
 * reload page hoặc restart BE sẽ mất hết "đã giao chương trình giảng dạy/quiz".
 *
 * Giờ: bảng `chat_system_events` (Drizzle).
 *  - addSystemEvent: insert row mới
 *  - getSystemEvents: query theo threadId, sort ASC
 *
 * Backward compat: API surface giữ nguyên (addSystemEvent, getSystemEvents)
 * nên `chat.routes.ts` không cần đổi call site.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { chatSystemEvents } from '../../../database/drizzle/schema.js';

export type SystemEventKind = 'curriculum' | 'quiz';

export interface AddSystemEventInput {
  id: string;
  threadId: string;
  kind: SystemEventKind;
  title: string;
  linkTarget: string;
  createdAt: string;
  createdBy: string;
}

/** Row system event đọc từ DB. */
export interface ChatSystemEventRecord {
  id: string;
  threadId: string;
  kind: SystemEventKind;
  title: string;
  linkTarget: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

/**
 * Insert 1 system event. Trả về row đã persist (kèm DB-generated createdAt
 * nếu muốn — nhưng ở đây ta set trước để deterministic).
 */
export async function addSystemEvent(
  db: Db,
  input: AddSystemEventInput,
): Promise<ChatSystemEventRecord> {
  const createdAt = new Date(input.createdAt).toISOString();
  await db.insert(chatSystemEvents).values({
    id: input.id,
    threadId: input.threadId,
    kind: input.kind,
    title: input.title,
    linkTarget: input.linkTarget,
    createdBy: input.createdBy,
    createdAt,
    updatedAt: createdAt,
  });

  return {
    id: input.id,
    threadId: input.threadId,
    kind: input.kind,
    title: input.title,
    linkTarget: input.linkTarget,
    createdAt,
    updatedAt: createdAt,
    createdBy: input.createdBy,
  };
}

/**
 * Lấy tất cả system events của 1 thread, sort ASC theo createdAt.
 * Không bao gồm soft-deleted.
 */
export async function getSystemEvents(
  db: Db,
  threadId: string,
): Promise<ChatSystemEventRecord[]> {
  const rows = await db
    .select()
    .from(chatSystemEvents)
    .where(and(eq(chatSystemEvents.threadId, threadId), isNull(chatSystemEvents.deletedAt)))
    .orderBy(asc(chatSystemEvents.createdAt));

  return rows.map((row) => ({
    id: row.id,
    threadId: row.threadId,
    kind: row.kind as SystemEventKind,
    title: row.title,
    linkTarget: row.linkTarget,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdBy: row.createdBy,
  }));
}
