import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, getDb, type Db } from '../../src/database/db.js';
import { sessionRooms, sessionRecordings } from '../../src/database/drizzle/schema.js';
import { eq } from 'drizzle-orm';
import { SessionRecordingService } from '../../src/modules/session-room/application/sessionRecordingService.js';

afterAll(closeDb);

describe('recording persistence in MSSQL', () => {
  it('keeps one id on repeated uploads and retains the longer audio, rolling back all writes', async (context) => {
    const db = await getDb();
    const [room] = await db.select({ id: sessionRooms.id }).top(1).from(sessionRooms);
    if (!room) {
      context.skip();
      return;
    }
    const rollback = new Error('ROLLBACK_RECORDING_TEST');
    await expect(
      db.transaction(
        async (tx) => {
          const service = new SessionRecordingService({
            transaction: async (cb: (executor: typeof tx) => Promise<unknown>) => await cb(tx),
          } as unknown as Db);
          const input = {
            roomId: room.id,
            callId: randomUUID(),
            uploadedBy: 'recording-integration-test',
            mime: 'audio/webm',
            durationSeconds: 5,
            audio: Buffer.from('short-audio'),
          };
          const first = await service.save(input);
          const second = await service.save({
            ...input,
            durationSeconds: 24,
            audio: Buffer.from('longer-audio'),
          });
          const third = await service.save(input);
          expect(first.created).toBe(true);
          expect(second).toEqual({ id: first.id, created: false });
          expect(third).toEqual({ id: first.id, created: false });
          const rows = await tx
            .select()
            .from(sessionRecordings)
            .where(eq(sessionRecordings.callId, input.callId));
          expect(rows).toHaveLength(1);
          expect(rows[0]?.durationSeconds).toBe(24);
          expect(rows[0]?.audio).toEqual(Buffer.from('longer-audio'));
          throw rollback;
        },
        { isolationLevel: 'serializable' },
      ),
    ).rejects.toBe(rollback);
  });
});
