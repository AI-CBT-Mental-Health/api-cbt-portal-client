/**
 * @file ChatSystemEventsStore — persist system events xuộng DB thay vì
 * in-memory. Trước Phase 10 fix bug 2, store chỉ trong RAM → counselor
 * reload page hoặc restart BE sẽ mất hết "đã giao khoá học/quiz".
 *
 * Giờ: `ChatSystemEvent` entity + `systemEventsRepo` TypeORM.
 *  - addSystemEvent: insert row mới
 *  - getSystemEvents: query theo threadId, sort ASC
 *
 * Backward compat: API surface giữ nguyên (addSystemEvent, getSystemEvents)
 * nên `chat.routes.ts` không cần đổi call site.
 */
import type { Repository } from 'typeorm';
import type { ChatSystemEvent } from '../../../database/entities/ChatSystemEvent.js';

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

/**
 * Insert 1 system event. Trả về row đã persist (kèm DB-generated createdAt
 * nếu muốn — nhưng ở đây ta set trước để deterministic).
 */
export async function addSystemEvent(
  input: AddSystemEventInput,
  repo: Repository<ChatSystemEvent>,
): Promise<ChatSystemEvent> {
  const row = repo.create({
    id: input.id,
    threadId: input.threadId,
    kind: input.kind,
    title: input.title,
    linkTarget: input.linkTarget,
    createdBy: input.createdBy,
    createdAt: new Date(input.createdAt),
    updatedAt: new Date(input.createdAt),
  });
  return await repo.save(row);
}

/**
 * Lấy tất cả system events của 1 thread, sort ASC theo createdAt.
 * Bao gồm cả soft-deleted? Không — TypeORM mặc định filter deletedAt NULL.
 */
export async function getSystemEvents(
  threadId: string,
  repo: Repository<ChatSystemEvent>,
): Promise<ChatSystemEvent[]> {
  return await repo.find({
    where: { threadId },
    order: { createdAt: 'ASC' },
  });
}
