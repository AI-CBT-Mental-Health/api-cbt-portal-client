import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import {
  aiDrafts,
  aiDraftVersions,
  outboxEvents,
  therapySessions,
  users,
} from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AssistantContext } from './assistantContext.js';
import type { AssistantActor } from '../domain/assistantPolicy.js';
import { SoapNoteLlmSchema, type SoapNoteValidated } from '../domain/validators.js';
import { draftSoapNote } from './aiService.js';

type SoapDraft = typeof aiDrafts.$inferSelect;
type SoapDraftVersion = typeof aiDraftVersions.$inferSelect;

export class SoapDraftService {
  constructor(private readonly db: Db) {}

  private async session(actor: AssistantActor, sessionId: string) {
    if (actor.role !== 'therapist') throw AppError.forbidden();
    const [session] = await this.db
      .select()
      .from(therapySessions)
      .where(and(eq(therapySessions.id, sessionId), isNull(therapySessions.deletedAt)));
    if (!session?.clientId) throw AppError.notFound('Buổi trị liệu');
    if (session.counselorId !== actor.id) throw AppError.forbidden();
    const [account] = await this.db
      .select({ status: users.status, role: users.role })
      .from(users)
      .where(and(eq(users.id, actor.id), isNull(users.deletedAt)));
    if (account?.status !== 'active' || account.role !== actor.role) throw AppError.forbidden();
    await new AssistantContext(this.db).assertClient(actor, session.clientId);
    return session;
  }

  async list(actor: AssistantActor, sessionId: string): Promise<SoapDraft[]> {
    await this.session(actor, sessionId);
    return this.db
      .select()
      .from(aiDrafts)
      .where(and(eq(aiDrafts.sessionId, sessionId), eq(aiDrafts.actorId, actor.id)));
  }

  async generate(actor: AssistantActor, sessionId: string, transcript: string): Promise<SoapDraft> {
    await this.session(actor, sessionId);
    const generated = await draftSoapNote({ transcript }, { userId: actor.id });
    if (
      !generated ||
      ![generated.subjective, generated.objective, generated.assessment, generated.plan].some(
        (value) => /\p{L}/u.test(value),
      )
    ) {
      throw AppError.validation(
        null,
        'Chưa đủ nội dung để tạo bản nháp SOAP. Hãy bổ sung diễn biến buổi trị liệu.',
      );
    }
    return this.db.transaction(
      async (tx) => {
        const service = new SoapDraftService(tx as unknown as Db);
        const session = await service.session(actor, sessionId);
        const id = randomUUID();
        const content = JSON.stringify(generated);
        const [draft] = await tx.insert(aiDrafts).output().values({
          id,
          actorId: actor.id,
          clientId: session.clientId!,
          sessionId,
          content,
          generatedContent: content,
        });
        if (!draft) throw new Error('SOAP_DRAFT_INSERT_FAILED');
        await tx.insert(aiDraftVersions).values({
          id: randomUUID(),
          draftId: id,
          actorId: actor.id,
          version: 1,
          content,
          status: 'draft',
        });
        return draft;
      },
      { isolationLevel: 'serializable' },
    );
  }

  async revise(
    actor: AssistantActor,
    id: string,
    version: number,
    input: SoapNoteValidated,
    approve: boolean,
  ): Promise<SoapDraft> {
    const validated = SoapNoteLlmSchema.parse(input);
    if (
      ![validated.subjective, validated.objective, validated.assessment, validated.plan].some(
        (value) => /\p{L}/u.test(value),
      )
    ) {
      throw AppError.validation(
        null,
        'Không thể lưu hoặc duyệt bản SOAP rỗng. Hãy bổ sung nội dung buổi trị liệu.',
      );
    }
    const content = JSON.stringify(validated);
    return this.db.transaction(
      async (tx) => {
        const [draft] = await tx.select().from(aiDrafts).where(eq(aiDrafts.id, id));
        if (!draft) throw AppError.notFound('Bản nháp');
        if (draft.actorId !== actor.id) throw AppError.forbidden();
        await new SoapDraftService(tx as unknown as Db).session(actor, draft.sessionId);
        if (draft.version !== version)
          throw AppError.validation(null, 'Bản nháp đã thay đổi. Hãy tải lại phiên bản mới.');
        if (draft.status === 'approved') {
          if (approve && draft.content === content) return draft;
          throw AppError.validation(null, 'Bản đã duyệt không thể chỉnh sửa.');
        }
        const nextVersion = version + 1;
        const now = new Date().toISOString();
        const [updated] = await tx
          .update(aiDrafts)
          .set({
            version: nextVersion,
            content,
            status: approve ? 'approved' : 'draft',
            updatedAt: now,
            approvedBy: approve ? actor.id : null,
            approvedAt: approve ? now : null,
          })
          .where(and(eq(aiDrafts.id, id), eq(aiDrafts.version, version)))
          .output();
        if (!updated) throw AppError.validation(null, 'Bản nháp đã thay đổi.');
        await tx.insert(aiDraftVersions).values({
          id: randomUUID(),
          draftId: id,
          actorId: actor.id,
          version: nextVersion,
          content,
          status: updated.status,
        });
        if (approve) {
          await tx
            .update(therapySessions)
            .set({ notes: content, updatedAt: now })
            .where(eq(therapySessions.id, draft.sessionId));
          await tx.insert(outboxEvents).values({
            id: randomUUID(),
            eventType: 'soap.approved',
            aggregateId: id,
            actorId: actor.id,
          });
        }
        return updated;
      },
      { isolationLevel: 'serializable' },
    );
  }

  async history(actor: AssistantActor, id: string): Promise<SoapDraftVersion[]> {
    const [draft] = await this.db.select().from(aiDrafts).where(eq(aiDrafts.id, id));
    if (!draft) throw AppError.notFound('Bản nháp');
    if (draft.actorId !== actor.id) throw AppError.forbidden();
    await this.session(actor, draft.sessionId);
    return this.db.select().from(aiDraftVersions).where(eq(aiDraftVersions.draftId, id));
  }
}
