import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import type { Db } from '../../src/database/db.js';
import { getDb } from '../../src/database/db.js';
import { ensureDatabase, closeDatabase } from './harness.js';
import {
  aiDrafts,
  aiDraftVersions,
  outboxEvents,
  outboxReceipts,
  users,
  clientProfiles,
  therapySessions,
  auditLogs,
} from '../../src/database/drizzle/schema.js';
import { SoapDraftService } from '../../src/modules/ai/application/soapDraftService.js';
import { applySoapApproved, startOutboxRuntime } from '../../src/core/queue/outboxRuntime.js';
import { closeCoordinationRedis } from '../../src/core/cache/coordinationRedis.js';
import { setTimeout as delay } from 'node:timers/promises';

const generated = {
  subjective: 'Lời kể',
  objective: 'Quan sát',
  assessment: 'Nhận định',
  plan: 'Theo dõi',
  homeworkSuggestions: [],
};
const mocks = vi.hoisted(() => ({ draft: vi.fn() }));
vi.mock('../../src/modules/ai/application/aiService.js', () => ({ draftSoapNote: mocks.draft }));

describe('SOAP version approval and durable outbox on real SQL/Redis', () => {
  let db: Db;
  const suffix = randomUUID().slice(0, 8);
  const therapist = { id: `verify-t-${suffix}`, role: 'therapist' as const };
  const other = { id: `verify-o-${suffix}`, role: 'therapist' as const };
  const client = `verify-c-${suffix}`;
  const session = `verify-s-${suffix}`;
  const eventIds: string[] = [];
  const draftIds: string[] = [];
  let runtime: Awaited<ReturnType<typeof startOutboxRuntime>> | undefined;
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    db = await getDb();
    for (const [id, role] of [
      [therapist.id, 'therapist'],
      [other.id, 'therapist'],
      [client, 'client'],
    ] as const) {
      await db.insert(users).values({
        id,
        email: `${id}@test.invalid`,
        passwordHash: 'x',
        fullName: 'Verification',
        nickname: 'Verify',
        uniqueCode: `@${id}`,
        role,
        status: 'active',
      });
    }
    await db
      .insert(clientProfiles)
      .values({ id: client, userId: client, anonCode: client, assignedCounselorId: therapist.id });
    await db.insert(therapySessions).values({
      id: session,
      clientId: client,
      counselorId: therapist.id,
      title: 'Verification',
      scheduledAt: '2026-12-01T09:00:00.000Z',
    });
    mocks.draft.mockResolvedValue(generated);
  });
  afterAll(async () => {
    await runtime?.close();
    if (db) {
      if (eventIds.length)
        await db.delete(outboxReceipts).where(inArray(outboxReceipts.eventId, eventIds));
      await db.delete(outboxEvents).where(eq(outboxEvents.actorId, therapist.id));
      for (const id of draftIds)
        await db.delete(aiDraftVersions).where(eq(aiDraftVersions.draftId, id));
      await db.delete(aiDrafts).where(eq(aiDrafts.actorId, therapist.id));
      await db.delete(auditLogs).where(eq(auditLogs.actorId, therapist.id));
      await db.delete(therapySessions).where(eq(therapySessions.id, session));
      await db.delete(clientProfiles).where(eq(clientProfiles.id, client));
      await db.delete(users).where(inArray(users.id, [therapist.id, other.id, client]));
    }
    await closeCoordinationRedis();
    await closeDatabase();
  });

  it('rejects empty generated SOAP without creating a misleading draft', async () => {
    mocks.draft.mockResolvedValueOnce({
      subjective: '',
      objective: '',
      assessment: '',
      plan: '',
      homeworkSuggestions: [],
    });
    await expect(
      new SoapDraftService(db).generate(therapist, session, 'Short transcript'),
    ).rejects.toMatchObject({ status: 422 });
    expect(await db.select().from(aiDrafts).where(eq(aiDrafts.actorId, therapist.id))).toHaveLength(
      0,
    );
  });

  it('rejects punctuation-only generated SOAP', async () => {
    mocks.draft.mockResolvedValueOnce({
      subjective: '...',
      objective: '---',
      assessment: '?!',
      plan: '   ',
      homeworkSuggestions: [],
    });
    await expect(
      new SoapDraftService(db).generate(therapist, session, 'Synthetic transcript'),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('persists edits, rejects stale versions and publishes only after approval', async () => {
    const service = new SoapDraftService(db);
    const draft = await service.generate(therapist, session, 'Explicitly shared transcript');
    draftIds.push(draft.id);
    expect((await service.list(therapist, session))[0]?.id).toBe(draft.id);
    expect(
      (await db.select().from(therapySessions).where(eq(therapySessions.id, session)))[0]?.notes,
    ).toBeNull();
    await expect(
      service.revise(
        therapist,
        draft.id,
        1,
        { subjective: '', objective: '', assessment: '', plan: '', homeworkSuggestions: [] },
        true,
      ),
    ).rejects.toMatchObject({ status: 422 });
    const edited = { ...generated, plan: 'Kế hoạch đã chỉnh sửa' };
    const saved = await service.revise(therapist, draft.id, 1, edited, false);
    expect(saved.version).toBe(2);
    await expect(service.revise(therapist, draft.id, 1, generated, false)).rejects.toThrow(
      'đã thay đổi',
    );
    await expect(service.revise(other, draft.id, 2, edited, true)).rejects.toMatchObject({
      status: 403,
    });
    const approved = await service.revise(therapist, draft.id, 2, edited, true);
    expect(approved.status).toBe('approved');
    expect(approved.approvedBy).toBe(therapist.id);
    expect((await service.history(therapist, draft.id)).map((v) => v.version).sort()).toEqual([
      1, 2, 3,
    ]);
    expect(
      JSON.parse(
        (await db.select().from(therapySessions).where(eq(therapySessions.id, session)))[0]!.notes!,
      ).plan,
    ).toBe(edited.plan);
    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, draft.id));
    expect(events).toHaveLength(1);
    eventIds.push(events[0]!.id);
    const job = { eventId: events[0]!.id, aggregateId: draft.id };
    await applySoapApproved(db, job);
    await applySoapApproved(db, job);
    expect(
      await db.select().from(outboxReceipts).where(eq(outboxReceipts.eventId, job.eventId)),
    ).toHaveLength(1);
    expect(await db.select().from(auditLogs).where(eq(auditLogs.entityId, draft.id))).toHaveLength(
      1,
    );
    await expect(service.revise(therapist, draft.id, 3, generated, false)).rejects.toThrow(
      'không thể chỉnh sửa',
    );
  });

  it('refuses late generation and suppresses late job publication after reassignment', async () => {
    const service = new SoapDraftService(db);
    const draft = await service.generate(therapist, session, 'Transcript');
    draftIds.push(draft.id);
    const approved = await service.revise(therapist, draft.id, 1, generated, true);
    const [event] = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, approved.id));
    eventIds.push(event!.id);
    await db
      .update(clientProfiles)
      .set({ assignedCounselorId: other.id })
      .where(eq(clientProfiles.id, client));
    try {
      await expect(service.list(therapist, session)).rejects.toMatchObject({ status: 403 });
      await applySoapApproved(db, { eventId: event!.id, aggregateId: draft.id });
      expect(
        await db.select().from(auditLogs).where(eq(auditLogs.entityId, draft.id)),
      ).toHaveLength(0);
    } finally {
      await db
        .update(clientProfiles)
        .set({ assignedCounselorId: therapist.id })
        .where(eq(clientProfiles.id, client));
    }
    mocks.draft.mockImplementationOnce(async () => {
      await db
        .update(clientProfiles)
        .set({ assignedCounselorId: other.id })
        .where(eq(clientProfiles.id, client));
      return generated;
    });
    try {
      await expect(service.generate(therapist, session, 'Transcript')).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await db
        .update(clientProfiles)
        .set({ assignedCounselorId: therapist.id })
        .where(eq(clientProfiles.id, client));
    }
  });

  it('suppresses a queued clinical event after the actor account is deleted', async () => {
    const service = new SoapDraftService(db);
    const draft = await service.generate(
      therapist,
      session,
      'Synthetic transcript before deletion',
    );
    draftIds.push(draft.id);
    await service.revise(therapist, draft.id, 1, generated, true);
    const [event] = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, draft.id));
    eventIds.push(event!.id);
    await db
      .update(users)
      .set({ status: 'inactive', deletedAt: new Date().toISOString() })
      .where(eq(users.id, therapist.id));
    try {
      await applySoapApproved(db, { eventId: event!.id, aggregateId: draft.id });
      expect(
        await db.select().from(outboxReceipts).where(eq(outboxReceipts.eventId, event!.id)),
      ).toHaveLength(1);
      expect(
        await db.select().from(auditLogs).where(eq(auditLogs.entityId, draft.id)),
      ).toHaveLength(0);
      await expect(service.list(therapist, session)).rejects.toMatchObject({ status: 403 });
    } finally {
      await db
        .update(users)
        .set({ status: 'active', deletedAt: null })
        .where(eq(users.id, therapist.id));
    }
  });

  it('dispatches committed events through a real BullMQ worker', async () => {
    const service = new SoapDraftService(db);
    const draft = await service.generate(therapist, session, 'Transcript');
    draftIds.push(draft.id);
    await service.revise(therapist, draft.id, 1, generated, true);
    const [event] = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, draft.id));
    eventIds.push(event!.id);
    runtime = await startOutboxRuntime(db);
    const deadline = Date.now() + 10000;
    let receipts: unknown[];
    do {
      receipts = await db
        .select()
        .from(outboxReceipts)
        .where(eq(outboxReceipts.eventId, event!.id));
      if (receipts.length) break;
      await delay(100);
    } while (Date.now() < deadline);
    expect(receipts).toHaveLength(1);
    expect(await db.select().from(auditLogs).where(eq(auditLogs.entityId, draft.id))).toHaveLength(
      1,
    );
    await runtime.close();
    runtime = undefined;
    const waitingDraft = await service.generate(
      therapist,
      session,
      'Transcript after worker shutdown',
    );
    draftIds.push(waitingDraft.id);
    await service.revise(therapist, waitingDraft.id, 1, generated, true);
    const [waitingEvent] = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, waitingDraft.id));
    eventIds.push(waitingEvent!.id);
    expect(
      await db.select().from(outboxReceipts).where(eq(outboxReceipts.eventId, waitingEvent!.id)),
    ).toHaveLength(0);
    runtime = await startOutboxRuntime(db);
    const restartDeadline = Date.now() + 10000;
    do {
      receipts = await db
        .select()
        .from(outboxReceipts)
        .where(eq(outboxReceipts.eventId, waitingEvent!.id));
      if (receipts.length) break;
      await delay(100);
    } while (Date.now() < restartDeadline);
    expect(receipts).toHaveLength(1);
    expect(
      await db.select().from(auditLogs).where(eq(auditLogs.entityId, waitingDraft.id)),
    ).toHaveLength(1);
  });
});
