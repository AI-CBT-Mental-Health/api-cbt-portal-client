import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { type Relation } from '../utils/relationRef.js';
import { AppBaseEntity } from './AppBaseEntity.js';
import type { ChatThread  } from './ChatThread.js';

/**
 * ChatSystemEvent — system-generated message trong thread (vd: "đã giao
 * khoá học X", "đã giao quiz Y"). Render trong `ChatThread` như 1 bubble
 * centered với anchor link tới resource.
 *
 * Phase 10 (gọi lại): thay vì in-memory store (`systemEventsStore.js` đã
 * xoá) giờ persist xuống bảng `chat_system_events` để:
 *  - counselor reload page / server restart vẫn còn event
 *  - pagination + index cho thread có nhiều event
 *  - audit (created_by) + soft delete
 *
 * Quan hệ:
 *  - thread: CASCADE (khi xoá thread → xoá events)
 *  - createdBy: NO ACTION tới users
 */
@Entity('chat_system_events')
@Index(['threadId', 'createdAt'])
export class ChatSystemEvent extends AppBaseEntity {
  @Column({ name: 'thread_id', type: 'nvarchar', length: 64 })
  threadId!: string;

  @ManyToOne('ChatThread', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'thread_id' })
  thread!: Relation<ChatThread>

  @Column({ name: 'kind', type: 'nvarchar', length: 32 })
  kind!: 'curriculum' | 'quiz';

  @Column({ name: 'title', type: 'nvarchar', length: 255 })
  title!: string;

  @Column({ name: 'link_target', type: 'nvarchar', length: 500 })
  linkTarget!: string;

  /** User (counselor/admin) đã trigger event. */
  @Column({ name: 'created_by', type: 'nvarchar', length: 64 })
  createdBy!: string;
}
