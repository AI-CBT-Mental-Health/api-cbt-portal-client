import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import { exercises } from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';

export async function exerciseAccess(
  db: Db,
  id: string,
  user: { id: string; role: string },
): Promise<typeof exercises.$inferSelect> {
  const [exercise] = await db
    .select()
    .from(exercises)
    .where(and(eq(exercises.id, id), isNull(exercises.deletedAt)));
  if (!exercise) throw AppError.notFound('exercise');
  if (user.role === 'client' && exercise.clientId !== user.id) throw AppError.forbidden();
  if (user.role === 'therapist' && exercise.counselorId !== user.id) throw AppError.forbidden();
  if (!['client', 'therapist', 'supervisor', 'admin'].includes(user.role))
    throw AppError.forbidden();
  return exercise;
}
