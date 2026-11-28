import { and, eq, gt, gte, isNull } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import { therapySessions } from '../../../database/drizzle/schema.js';

/** A later completed lesson closes access to older appointments in the same care relationship.
 * A new appointment scheduled after that lesson remains available for follow-up work.
 */
export async function isRoomSuperseded(
  db: Db,
  session: typeof therapySessions.$inferSelect,
): Promise<boolean> {
  if (
    !session.courseId ||
    !session.clientId ||
    !session.counselorId ||
    session.sessionNumber == null ||
    !session.scheduledAt
  )
    return false;
  const [later] = await db
    .select({ id: therapySessions.id })
    .top(1)
    .from(therapySessions)
    .where(
      and(
        eq(therapySessions.courseId, session.courseId),
        eq(therapySessions.clientId, session.clientId),
        eq(therapySessions.counselorId, session.counselorId),
        gt(therapySessions.sessionNumber, session.sessionNumber),
        gte(therapySessions.scheduledAt, session.scheduledAt),
        eq(therapySessions.status, 'completed'),
        isNull(therapySessions.deletedAt),
      ),
    );
  return !!later;
}
