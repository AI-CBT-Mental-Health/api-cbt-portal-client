/**
 * @file ChatSystemEventsStore — lưu trong RAM các "system events" (giao khoá
 * học, giao quiz...) trong thread chat.
 *
 * Phase 10: thay vì persist xuống DB ngay (phải qua migration), ta lưu tạm
 * trong memory keyed by threadId. Cả counselor & client cùng truy cập nên
 * sẽ cùng thấy. Sau này migrate sang bảng `chat_system_events` thì chỉ cần
 * đổi implementation bên dưới.
 *
 * Lưu ý: in-memory → restart BE sẽ mất. Đủ cho session chat kéo dài vài
 * tiếng; nếu cần persist sau N giờ thì cần thêm cron flush xuống DB.
 *
 * @module modules/chat/domain/systemEventsStore
 */

/**
 * @typedef {Object} SystemEvent
 * @property {string} id
 * @property {string} threadId
 * @property {'curriculum'|'quiz'} kind
 * @property {string} title
 * @property {string} linkTarget
 * @property {string} createdAt
 * @property {string} createdBy
 */

/** @type {Map<string, SystemEvent[]>} */
const eventsByThread = new Map()

/**
 * Thêm 1 system event cho thread.
 * @param {SystemEvent} event
 * @returns {SystemEvent}
 */
export function addSystemEvent(event) {
  const list = eventsByThread.get(event.threadId) || []
  list.push(event)
  eventsByThread.set(event.threadId, list)
  return event
}

/**
 * Lấy tất cả system events của 1 thread.
 * @param {string} threadId
 * @returns {SystemEvent[]}
 */
export function getSystemEvents(threadId) {
  return eventsByThread.get(threadId) || []
}
