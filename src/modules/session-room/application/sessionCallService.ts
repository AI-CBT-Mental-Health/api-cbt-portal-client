import { and, eq } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import { sessionRooms, sessionCalls, therapySessions } from '../../../database/drizzle/schema.js';
import { resolveRoomWindow } from '../domain/roomPolicy.js';

export async function trackSessionCall(
  db: Db,
  threadId: string,
  callId: string,
  event: string,
): Promise<string | null> {
  const [room] = await db
    .select()
    .from(sessionRooms)
    .where(eq(sessionRooms.chatThreadId, threadId));
  if (!room) return null;
  const [session] = await db
    .select()
    .from(therapySessions)
    .where(eq(therapySessions.id, room.therapySessionId));
  if (!session) return null;
  if (event === 'call:invite') {
    const [existing] = await db.select().from(sessionCalls).where(eq(sessionCalls.id, callId));
    if (!existing)
      await db
        .insert(sessionCalls)
        .values({ id: callId, roomId: room.id, startedAt: new Date().toISOString() });
  } else if (['call:end', 'call:reject'].includes(event)) {
    await db
      .update(sessionCalls)
      .set({ endedAt: new Date().toISOString() })
      .where(and(eq(sessionCalls.id, callId), eq(sessionCalls.roomId, room.id)));
  }
  return resolveRoomWindow(session, new Date(), !!room.closedAt).closesAt;
}
