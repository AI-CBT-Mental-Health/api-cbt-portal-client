import type { Repository } from 'typeorm';
import type { ChatSystemEvent } from '../../../database/entities/ChatSystemEvent.js';

export interface SystemEvent {
  id: string;
  threadId: string;
  kind: 'curriculum' | 'quiz';
  title: string;
  linkTarget: string;
  createdAt: string;
  createdBy: string;
}

export function addSystemEvent(
  event: SystemEvent,
  repo: Repository<ChatSystemEvent>,
): Promise<ChatSystemEvent>;

export function getSystemEvents(
  threadId: string,
  repo: Repository<ChatSystemEvent>,
): Promise<ChatSystemEvent[]>;
