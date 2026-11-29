import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../../database/db.js';
import { users } from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';

// Includes the leading @ within the database's nvarchar(32) limit.
export const uniqueCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^@?[a-z0-9][a-z0-9._-]{2,30}$/, '@id gồm 3–31 ký tự sau dấu @.')
  .transform((code) => (code.startsWith('@') ? code : `@${code}`));

export function identityDates(user: {
  identityConfirmedAt?: string | null;
  nicknameChangedAt?: string | null;
  uniqueCodeChangedAt?: string | null;
}): { nicknameChangeAvailableAt: string | null; uniqueCodeChangeAvailableAt: string | null } {
  const next = (date: string | null | undefined, days: number) =>
    date
      ? new Date(
          new Date(/[zZ]|[+-]\d\d:\d\d$/.test(date) ? date : `${date}Z`).getTime() +
            days * 86400000,
        ).toISOString()
      : null;
  return {
    nicknameChangeAvailableAt: next(user.nicknameChangedAt ?? user.identityConfirmedAt, 7),
    uniqueCodeChangeAvailableAt: next(user.uniqueCodeChangedAt ?? user.identityConfirmedAt, 14),
  };
}

function duplicateKey(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { number?: number; cause?: unknown; originalError?: unknown };
  return (
    e.number === 2601 || e.number === 2627 || duplicateKey(e.cause) || duplicateKey(e.originalError)
  );
}

export async function saveIdentity(
  db: Db,
  userId: string,
  patch: { nickname?: string; uniqueCode?: string },
  confirm = false,
): Promise<
  ReturnType<typeof identityDates> & {
    nickname: string;
    uniqueCode: string;
    identityConfirmedAt: string | null;
    nicknameChangedAt: string | null;
    uniqueCodeChangedAt: string | null;
  }
> {
  try {
    return await db.transaction(async (tx) => {
      // Serialize edits to the same account so concurrent requests cannot bypass cooldowns.
      await tx.execute(sql`SELECT id FROM users WITH (UPDLOCK, HOLDLOCK) WHERE id = ${userId}`);
      const [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt)));
      if (!user) throw AppError.notFound('tài khoản');
      const now = new Date().toISOString();
      const dates = identityDates(user);
      const nicknameChanged = patch.nickname !== undefined && patch.nickname !== user.nickname;
      const codeChanged = patch.uniqueCode !== undefined && patch.uniqueCode !== user.uniqueCode;
      for (const [changed, available, label] of [
        [nicknameChanged, dates.nicknameChangeAvailableAt, 'Biệt danh'],
        [codeChanged, dates.uniqueCodeChangeAvailableAt, '@id'],
      ] as const) {
        if (
          user.identityConfirmedAt &&
          changed &&
          available &&
          new Date(available).getTime() > new Date(now).getTime()
        )
          throw AppError.conflict(
            `${label} có thể đổi từ ${new Date(available).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}.`,
          );
      }
      if (codeChanged) {
        const [owner] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.uniqueCode, patch.uniqueCode!));
        if (owner && owner.id !== userId)
          throw AppError.conflict('Mã @id đã được sử dụng. Hãy chọn mã khác.');
      }
      const initial = confirm && !user.identityConfirmedAt;
      if (initial || nicknameChanged || codeChanged) {
        await tx
          .update(users)
          .set({
            ...(patch.nickname !== undefined ? { nickname: patch.nickname } : {}),
            ...(patch.uniqueCode !== undefined ? { uniqueCode: patch.uniqueCode } : {}),
            ...(initial ? { identityConfirmedAt: now } : {}),
            ...(initial || nicknameChanged ? { nicknameChangedAt: now } : {}),
            ...(initial || codeChanged ? { uniqueCodeChangedAt: now } : {}),
            updatedAt: now,
          })
          .where(eq(users.id, userId));
      }
      const [saved] = await tx.select().from(users).where(eq(users.id, userId));
      return {
        nickname: saved!.nickname,
        uniqueCode: saved!.uniqueCode,
        identityConfirmedAt: saved!.identityConfirmedAt,
        nicknameChangedAt: saved!.nicknameChangedAt,
        uniqueCodeChangedAt: saved!.uniqueCodeChangedAt,
        ...identityDates(saved!),
      };
    });
  } catch (error) {
    if (duplicateKey(error)) throw AppError.conflict('Mã @id đã được sử dụng. Hãy chọn mã khác.');
    throw error;
  }
}
