export interface SystemEvent {
  id: string
  threadId: string
  kind: 'curriculum' | 'quiz'
  title: string
  linkTarget: string
  createdAt: string
  createdBy: string
}

export function addSystemEvent(event: SystemEvent): SystemEvent
export function getSystemEvents(threadId: string): SystemEvent[]
